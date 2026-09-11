import { prisma } from "@/lib/prisma";
import { logger } from "@/lib/logger";
import { getAIProvider } from "@/ai";
import { PROMPT_VERSION } from "@/ai/schema";
import { recordAuditLog } from "@/services/audit-service";
import { transitionClaimStatus, evaluateRulesForClaim } from "@/services/claim-service";
import { config } from "@/lib/config";
import type { ClaimAnalyzeJob } from "@/jobs/queue";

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
    await transitionClaimStatus(claim.tenantId, claim.id, nextStatus, {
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
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error("claim.analyze failed", { claimId: claim.id, error: message });

    await prisma.aIRun.update({ where: { id: aiRun.id }, data: { status: "FAILED", error: message, completedAt: new Date() } });
    await prisma.claim.update({ where: { id: claim.id }, data: { aiStatus: "FAILED" } });

    await transitionClaimStatus(claim.tenantId, claim.id, "MANUAL_REVIEW", {
      reason: "AI-Analyse fehlgeschlagen - manuelle Prüfung erforderlich.",
      actorUserId: null,
    }).catch(() => undefined);

    await recordAuditLog({
      tenantId: claim.tenantId,
      action: "AI_ANALYSIS_FAILED",
      targetType: "Claim",
      targetId: claim.id,
      result: "FAILURE",
      metadata: { aiRunId: aiRun.id, error: message },
    });
  }
}
