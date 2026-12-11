import { prisma } from "@/lib/prisma";
import { logger } from "@/lib/logger";
import { getAIProvider } from "@/ai";
import { PROMPT_VERSION, type PolicyFacts } from "@/ai/analysis/schema";
import { prepareDocuments } from "@/ai/analysis/inputs";
import { runClaimAnalysis } from "@/ai/analysis/pipeline";
import { getInvoiceExtractionTiers } from "@/ai/extraction";
import { extractTiered } from "@/ai/extraction/tiered-extraction";
import { checkPolicyCoverage } from "@/domain/policy-coverage";
import { getStorageProvider } from "@/storage";
import { emitClaimEvent } from "@/services/webhook-service";
import { recordAuditLog } from "@/services/audit-service";
import { transitionClaimStatus, evaluateRulesForClaim } from "@/services/claim-service";
import { notifyClaimStaff } from "@/services/notification-service";
import { canTransition, isReopenTransition } from "@/domain/claim-workflow";
import { config } from "@/lib/config";
import { documentFingerprints } from "@/domain/invoice/text-identity";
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
    include: { documents: { where: { deletedAt: null }, orderBy: { uploadedAt: "asc" } }, policy: true },
  });
  if (!claim) return;

  await prisma.claim.update({ where: { id: claim.id }, data: { aiStatus: "PROCESSING" } });
  // A claim waiting for information goes back to processing when it is analysed
  // again (typically after documents were added); if information is still
  // missing, the result puts it back to NEEDS_INFORMATION.
  if (claim.status === "RECEIVED" || claim.status === "NEEDS_INFORMATION") {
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
    const prepared = await prepareDocuments(usableDocuments, {
      acceptsImages: provider.acceptsImages,
      load: async (documentId) => {
        const doc = usableDocuments.find((d) => d.id === documentId);
        if (!doc) throw new Error("Document not part of this claim.");
        return getStorageProvider().getObject(doc.storageKey);
      },
    });

    // Same content uploaded to another claim of this tenant — never across tenants.
    const checksums = [...new Set(usableDocuments.map((d) => d.checksumSha256))];
    const elsewhere = checksums.length
      ? await prisma.document.findMany({
          where: { tenantId: claim.tenantId, checksumSha256: { in: checksums }, claimId: { not: claim.id }, deletedAt: null },
          select: { checksumSha256: true, claim: { select: { claimNumber: true, deletedAt: true } } },
        })
      : [];
    const duplicatesInOtherClaims = usableDocuments.flatMap((d) => {
      const other = elsewhere.find((e) => e.checksumSha256 === d.checksumSha256 && !e.claim.deletedAt);
      return other ? [{ documentId: d.id, filename: d.originalFilename, otherClaimNumber: other.claim.claimNumber }] : [];
    });
    // The same invoice (issuer UID/IBAN + number from the text, payment reference
    // and account from the QR code) in another
    // claim of this tenant — also when the file itself differs. Tenant-scoped.
    const prints = usableDocuments.map((d) => ({ doc: d, prints: documentFingerprints(d.extractedText ?? "", d.qrBillPayload) }));
    const keys = [...new Set(prints.flatMap((p) => p.prints.map((f) => f.key)))];
    const knownPrints = keys.length
      ? await prisma.invoiceFingerprint.findMany({
          where: { tenantId: claim.tenantId, key: { in: keys }, claimId: { not: claim.id }, claim: { deletedAt: null }, document: { deletedAt: null } },
          select: { key: true, claim: { select: { claimNumber: true } } },
        })
      : [];
    const duplicateInvoicesInOtherClaims = prints.flatMap(({ doc, prints: own }) => {
      const hits = own.filter((f) => knownPrints.some((k) => k.key === f.key));
      if (!hits.length) return [];
      const strength = hits.some((f) => f.strength === "STRONG") ? ("STRONG" as const) : ("POSSIBLE" as const);
      const other = knownPrints.find((k) => hits.some((f) => f.key === k.key))!;
      return [{ documentId: doc.id, filename: doc.originalFilename, otherClaimNumber: other.claim.claimNumber, strength, reasons: [...new Set(hits.map((f) => f.reason))] }];
    });

    const duplicatesWithinClaim = checksums
      .map((c) => usableDocuments.filter((d) => d.checksumSha256 === c))
      .filter((group) => group.length > 1)
      .map((group) => ({ documentIds: group.map((d) => d.id), filenames: group.map((d) => d.originalFilename) }));

    const coverage = claim.policy ? checkPolicyCoverage(claim.policy, claim.incidentDate) : null;
    const policy: PolicyFacts | null = claim.policy
      ? {
          policyNumber: claim.policy.policyNumber,
          productType: claim.policy.productType,
          validFrom: claim.policy.validFrom?.toISOString().slice(0, 10) ?? null,
          validUntil: claim.policy.validUntil?.toISOString().slice(0, 10) ?? null,
          status: claim.policy.status,
          incidentWithinPeriod:
            coverage?.verdict === "COVERED" ? true : coverage?.verdict === "BEFORE_START" || coverage?.verdict === "AFTER_END" ? false : null,
        }
      : null;

    const tiers = getInvoiceExtractionTiers();
    const run = await runClaimAnalysis(provider, {
      input: {
        claim: {
          claimType: claim.claimType,
          description: claim.description,
          amountCents: claim.amountCents,
          currency: claim.currency,
          incidentDate: claim.incidentDate.toISOString(),
          location: claim.location,
        },
        policy: policy && { policyNumber: policy.policyNumber, productType: policy.productType, validFrom: policy.validFrom, validUntil: policy.validUntil, status: policy.status },
        documents: prepared.documents,
      },
      reportedAt: claim.reportedAt,
      now: new Date(),
      policy,
      duplicatesInOtherClaims,
      duplicatesWithinClaim,
      duplicateInvoicesInOtherClaims,
      skippedDocuments: prepared.skipped,
    }, { extractInvoices: tiers && ((input) => extractTiered(tiers.primary, tiers.fallback, input)) });
    const output = run.analysis;

    await prisma.aIRun.update({
      where: { id: aiRun.id },
      data: {
        output: output as never,
        usage: {
          inputTokens: run.usage?.inputTokens ?? null,
          outputTokens: run.usage?.outputTokens ?? null,
          attempts: run.attempts,
          latencyMs: run.latencyMs,
          imagesAnalyzed: output.quality.imagesAnalyzed,
          // Which model read the invoices, why the fallback was asked, and what it cost.
          invoiceExtraction: run.invoiceExtraction as never,
        },
        status: "COMPLETED",
        completedAt: new Date(),
        humanDecision: "PENDING",
      },
    });

    await prisma.claim.update({ where: { id: claim.id }, data: { aiStatus: "COMPLETED" } });

    // Remember this claim's invoice fingerprints for later claims (replaced on re-analysis).
    const docIds = usableDocuments.map((d) => d.id);
    await prisma.$transaction([
      prisma.invoiceFingerprint.deleteMany({ where: { tenantId: claim.tenantId, documentId: { in: docIds } } }),
      prisma.invoiceFingerprint.createMany({
        data: prints.flatMap(({ doc, prints: own }) => own.map((f) => ({ tenantId: claim.tenantId, claimId: claim.id, documentId: doc.id, key: f.key, strength: f.strength }))),
        skipDuplicates: true,
      }),
    ]);

    await evaluateRulesForClaim(claim.tenantId, claim.id).catch((err) =>
      logger.error("Rule evaluation failed", { claimId: claim.id, error: String(err) }),
    );

    const nextStatus = output.recommendation.action === "REQUEST_MORE_INFORMATION" ? "NEEDS_INFORMATION" : "AI_REVIEW";
    await transitionIfPossible(claim.tenantId, claim.id, nextStatus, {
      reason: nextStatus === "NEEDS_INFORMATION" ? "AI-Analyse: fehlende Angaben." : null,
      actorUserId: null,
    });

    await recordAuditLog({
      tenantId: claim.tenantId,
      action: "AI_ANALYSIS_COMPLETED",
      targetType: "Claim",
      targetId: claim.id,
      // Counts and codes only — the analysis text stays in the AIRun row.
      metadata: {
        aiRunId: aiRun.id,
        provider: provider.name,
        model: provider.model,
        promptVersion: PROMPT_VERSION,
        recommendation: output.recommendation.action,
        modelRecommendation: output.recommendation.modelAction,
        missingItems: output.missingInformation.length,
        findings: output.findings.length,
        ruleCodes: [...new Set(output.findings.map((f) => f.code).filter(Boolean))],
        guardrailEvents: output.guardrail.events.length,
        verifiedValues: output.quality.verifiedValues,
        unverifiedValues: output.quality.unverifiedOrMismatched,
        skippedDocuments: output.skippedDocuments.length,
        inputTokens: run.usage?.inputTokens ?? null,
        outputTokens: run.usage?.outputTokens ?? null,
        invoiceExtractionModel: run.invoiceExtraction?.usedModel ?? null,
        invoiceExtractionFallback: run.invoiceExtraction?.fallbackReasons ?? [],
      },
    });

    // Only the run and its recommended next step: the analysis text itself
    // is about the claimant and stays in ClaimAI. The recommendation is a
    // proposal for a person to review, not a decision.
    const current = await prisma.claim.findUniqueOrThrow({ where: { id: claim.id }, select: { id: true, claimNumber: true, status: true } });
    await emitClaimEvent(claim.tenantId, "claim.ai_completed", current, {
      aiRunId: aiRun.id,
      recommendedNextAction: output.recommendation.action,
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
