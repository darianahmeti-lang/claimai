import { prisma } from "@/lib/prisma";
import { ApiError } from "@/lib/api-error";
import { recordAuditLog } from "@/services/audit-service";
import { isClaimAnalysisV2 } from "@/ai/analysis/schema";

export interface FindingReviewInput {
  findingIndex: number;
  decision: "CONFIRMED" | "DISMISSED";
  reason?: string;
}

/**
 * A handler confirms or dismisses one finding of a completed analysis run.
 * Dismissing needs a reason. The verdict can be changed later; every change
 * is audited. It never changes the claim, the run's recommendation or its
 * output — the overall decision on the run stays a separate step.
 */
export async function reviewFinding(tenantId: string, claimId: string, runId: string, actorUserId: string, input: FindingReviewInput) {
  const reason = input.reason?.trim() || undefined;
  if (input.decision === "DISMISSED" && !reason) {
    throw new ApiError(400, "REASON_REQUIRED", "Zum Verwerfen eines Befunds wird eine Begründung benötigt.");
  }

  const run = await prisma.aIRun.findFirst({ where: { id: runId, claimId, tenantId, claim: { deletedAt: null } } });
  if (!run) throw new ApiError(404, "AI_RUN_NOT_FOUND", "AI-Analyse nicht gefunden.");
  if (run.status !== "COMPLETED" || !isClaimAnalysisV2(run.output)) {
    throw new ApiError(409, "AI_RUN_NOT_COMPLETED", "Diese Analyse ist nicht abgeschlossen.");
  }
  const finding = run.output.findings[input.findingIndex];
  if (!finding) throw new ApiError(404, "FINDING_NOT_FOUND", "Befund nicht gefunden.");

  const data = { decision: input.decision, reason: reason ?? null, reviewerId: actorUserId, code: finding.code ?? null };
  const review = await prisma.findingReview.upsert({
    where: { aiRunId_findingIndex: { aiRunId: run.id, findingIndex: input.findingIndex } },
    create: { tenantId, claimId, aiRunId: run.id, findingIndex: input.findingIndex, ...data },
    update: data,
  });

  await recordAuditLog({
    tenantId,
    actorUserId,
    action: "AI_FINDING_REVIEWED",
    targetType: "AIRun",
    targetId: run.id,
    metadata: { claimId, findingIndex: input.findingIndex, code: finding.code ?? null, decision: input.decision, reason: reason ?? null },
  });
  return review;
}
