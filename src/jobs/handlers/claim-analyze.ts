import { prisma } from "@/lib/prisma";
import { logger } from "@/lib/logger";
import { getAIProvider } from "@/ai";
import { PROMPT_VERSION } from "@/ai/schema";
import { emitClaimEvent } from "@/services/webhook-service";
import { recordAuditLog } from "@/services/audit-service";
import { transitionClaimStatus, evaluateRulesForClaim } from "@/services/claim-service";
import { notifyClaimStaff } from "@/services/notification-service";
import { canTransition, isReopenTransition } from "@/domain/claim-workflow";
import { config } from "@/lib/config";
import type { ClaimAnalyzeJob } from "@/jobs/queue";
import type { ClaimStatus } from "@prisma/client";

/**
 * Applies a status transition only if it is actually legal from the
 * claim's *current* DB status. AI analysis can be re-triggered manually
 * (the "AI-Analyse erneut starten" action) on a claim that already went
 * through review once — in that case the "next status" the AI recommends
 * (e.g. AI_REVIEW again) is often not a valid transition from where the
 * claim already is (e.g. already AI_REVIEW, or already moved on to
 * MANUAL_REVIEW by a human). That is not a failure: the analysis itself
 * still succeeded and its result is still useful for review, so this
 * silently skips a no-op/invalid transition instead of throwing — which
 * previously caused a *successful* AI run to be mislabeled FAILED purely
 * because of an unrelated status-transition error thrown after the real
 * work was already done.
 */
async function transitionIfPossible(
  tenantId: string,
  claimId: string,
  toStatus: ClaimStatus,
  opts: { reason?: string | null; actorUserId?: string | null },
): Promise<void> {
  const current = await prisma.claim.findUnique({ where: { id: claimId }, select: { status: true } });
  if (!current) return;
  // Reopening a settled claim is a deliberate act by a manager, never a
  // side effect of an analysis run: CLOSED -> MANUAL_REVIEW is a legal
  // transition, so without this guard a failed re-analysis would quietly
  // pull a closed claim back into the queue.
  if (isReopenTransition(current.status, toStatus)) return;
  if (canTransition(current.status, toStatus)) {
    await transitionClaimStatus(tenantId, claimId, toStatus, opts);
  }
}

/**
 * Claim -> AI analysis (spec §11, §65, §106, §187). AI failure never blocks
 * the claim: on error the claim moves to manual review instead of getting
 * stuck, and a human can always proceed without the AI result.
 */
export async function handleClaimAnalyze(data: ClaimAnalyzeJob): Promise<void> {
  const claim = await prisma.claim.findFirst({
    where: { id: data.claimId, tenantId: data.tenantId, deletedAt: null },
    include: { documents: { where: { deletedAt: null } } },
  });
  if (!claim) return;

  await prisma.claim.update({ where: { id: claim.id }, data: { aiStatus: "PROCESSING" } });
  if (claim.status === "RECEIVED") {
    await transitionClaimStatus(claim.tenantId, claim.id, "PROCESSING", { reason: null, actorUserId: null });
  }

  const usableDocuments = claim.documents
    .filter((d) => d.scanStatus === "CLEAN" && d.processingStatus === "COMPLETED")
    .slice(0, config.AI_MAX_DOCUMENTS_PER_CLAIM);

  const provider = getAIProvider();

  const aiRun = await prisma.aIRun.create({
    data: {
      tenantId: claim.tenantId,
      claimId: claim.id,
      provider: provider.name,
      model: provider.model,
      promptVersion: PROMPT_VERSION,
      inputDocumentIds: usableDocuments.map((d) => d.id),
      status: "RUNNING",
    },
  });

  await recordAuditLog({
    tenantId: claim.tenantId,
    action: "AI_ANALYSIS_STARTED",
    targetType: "Claim",
    targetId: claim.id,
    metadata: { aiRunId: aiRun.id, provider: provider.name },
  });

  try {
    const output = await provider.analyzeClaim({
      claim: {
        claimType: claim.claimType,
        description: claim.description,
        amountCents: claim.amountCents,
        currency: claim.currency,
        incidentDate: claim.incidentDate.toISOString(),
        location: claim.location,
      },
      documents: usableDocuments.map((d) => ({ documentId: d.id, text: d.extractedText ?? "" })),
    });

    await prisma.aIRun.update({
      where: { id: aiRun.id },
      data: { output: output as never, status: "COMPLETED", completedAt: new Date(), humanDecision: "PENDING" },
    });

    await prisma.claim.update({ where: { id: claim.id }, data: { aiStatus: "COMPLETED" } });

    await evaluateRulesForClaim(claim.tenantId, claim.id).catch((err) =>
      logger.error("Rule evaluation failed", { claimId: claim.id, error: String(err) }),
    );

    const nextStatus =
      output.recommendedNextAction === "REQUEST_MORE_INFORMATION" ? "NEEDS_INFORMATION" : "AI_REVIEW";
    await transitionIfPossible(claim.tenantId, claim.id, nextStatus, {
      reason: nextStatus === "NEEDS_INFORMATION" ? "AI-Analyse: fehlende Angaben." : null,
      actorUserId: null,
    });

    await recordAuditLog({
      tenantId: claim.tenantId,
      action: "AI_ANALYSIS_COMPLETED",
      targetType: "Claim",
      targetId: claim.id,
      metadata: { aiRunId: aiRun.id },
    });

    // Only the run and its recommended next step: the analysis text itself
    // is about the claimant and stays in ClaimAI. The recommendation is a
    // proposal for a person to review, not a decision.
    const current = await prisma.claim.findUniqueOrThrow({ where: { id: claim.id }, select: { id: true, claimNumber: true, status: true } });
    await emitClaimEvent(claim.tenantId, "claim.ai_completed", current, {
      aiRunId: aiRun.id,
      recommendedNextAction: output.recommendedNextAction,
    });

    await notifyClaimStaff(claim.tenantId, claim.id, {
      type: nextStatus === "NEEDS_INFORMATION" ? "CLAIM_NEEDS_INFORMATION" : "AI_ANALYSIS_COMPLETED",
      title:
        nextStatus === "NEEDS_INFORMATION"
          ? `Weitere Informationen erforderlich: ${claim.claimNumber}`
          : `AI-Analyse fertig: ${claim.claimNumber}`,
      body:
        nextStatus === "NEEDS_INFORMATION"
          ? "Die AI-Analyse hat fehlende Angaben festgestellt."
          : "Die AI-Analyse wurde abgeschlossen und wartet auf menschliche Prüfung.",
    }).catch(() => undefined);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error("claim.analyze failed", { claimId: claim.id, error: message });

    await prisma.aIRun.update({ where: { id: aiRun.id }, data: { status: "FAILED", error: message, completedAt: new Date() } });
    await prisma.claim.update({ where: { id: claim.id }, data: { aiStatus: "FAILED" } });

    await transitionIfPossible(claim.tenantId, claim.id, "MANUAL_REVIEW", {
      reason: "AI-Analyse fehlgeschlagen - manuelle Prüfung erforderlich.",
      actorUserId: null,
    });

    await recordAuditLog({
      tenantId: claim.tenantId,
      action: "AI_ANALYSIS_FAILED",
      targetType: "Claim",
      targetId: claim.id,
      result: "FAILURE",
      metadata: { aiRunId: aiRun.id, error: message },
    });

    await notifyClaimStaff(claim.tenantId, claim.id, {
      type: "AI_ANALYSIS_FAILED",
      title: `AI-Analyse fehlgeschlagen: ${claim.claimNumber}`,
      body: "Die AI-Analyse konnte nicht abgeschlossen werden — manuelle Prüfung erforderlich.",
    }).catch(() => undefined);
  }
}
