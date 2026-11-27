import { prisma } from "@/lib/prisma";
import { ApiError } from "@/lib/api-error";
import { recordAuditLog } from "@/services/audit-service";

export interface AiDecisionInput {
  decision: "ACCEPTED" | "OVERRIDDEN";
  overrideReason?: string;
}

/**
 * Human-in-the-loop decision on an AI run (spec §13, §105-106). AI never
 * finalizes a claim decision on its own — this is the only place a human
 * accepts or overrides an AI recommendation, and it is always audited.
 * Accepting or overriding the analysis does not change the claim's status:
 * that stays a separate, deliberate step.
 */
export async function recordAiDecision(tenantId: string, claimId: string, runId: string, actorUserId: string, input: AiDecisionInput) {
  if (input.decision === "OVERRIDDEN" && !input.overrideReason) {
    throw new ApiError(400, "REASON_REQUIRED", "Für ein Override wird eine Begründung benötigt.");
  }

  const run = await prisma.aIRun.findFirst({ where: { id: runId, claimId, tenantId } });
  if (!run) throw new ApiError(404, "AI_RUN_NOT_FOUND", "AI-Analyse nicht gefunden.");
  if (run.status !== "COMPLETED") throw new ApiError(409, "AI_RUN_NOT_COMPLETED", "Diese Analyse ist nicht abgeschlossen.");
  // A recorded human decision is part of the file; it is not overwritten.
  // A new analysis run gets its own decision.
  if (run.humanDecision && run.humanDecision !== "PENDING") {
    throw new ApiError(409, "AI_DECISION_EXISTS", "Zu dieser Analyse wurde bereits entschieden.");
  }

  const updated = await prisma.aIRun.update({
    where: { id: run.id },
    data: {
      humanDecision: input.decision,
      humanReviewerId: actorUserId,
      overrideReason: input.overrideReason,
      decidedAt: new Date(),
    },
  });

  await recordAuditLog({
    tenantId,
    actorUserId,
    action: input.decision === "ACCEPTED" ? "AI_DECISION_APPROVED" : "AI_DECISION_OVERRIDDEN",
    targetType: "AIRun",
    targetId: run.id,
    metadata: { claimId, overrideReason: input.overrideReason },
  });

  return updated;
}
