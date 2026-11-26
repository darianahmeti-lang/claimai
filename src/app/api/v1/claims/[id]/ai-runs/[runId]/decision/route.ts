import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { toApiResponse, ApiError } from "@/lib/api-error";
import { parseJsonBody } from "@/lib/api-handler";
import { requireTenantContext, requireRole } from "@/server/tenant-context";
import { prisma } from "@/lib/prisma";
import { recordAuditLog } from "@/services/audit-service";

const schema = z.object({
  decision: z.enum(["ACCEPTED", "OVERRIDDEN"]),
  overrideReason: z.string().trim().max(1000).optional(),
});

/**
 * Human-in-the-loop decision on an AI run (spec §13, §105-106). AI never
 * finalizes a claim decision on its own — this is the only place a human
 * accepts or overrides an AI recommendation, and it is always audited.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string; runId: string }> }) {
  try {
    const { id, runId } = await params;
    const ctx = await requireTenantContext();
    requireRole(ctx, ["TENANT_ADMIN", "MANAGER", "CLAIMS_AGENT"]);

    const input = await parseJsonBody(req, schema);
    if (input.decision === "OVERRIDDEN" && !input.overrideReason) {
      throw new ApiError(400, "REASON_REQUIRED", "Für ein Override wird eine Begründung benötigt.");
    }

    const run = await prisma.aIRun.findFirst({ where: { id: runId, claimId: id, tenantId: ctx.tenant.id } });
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
        humanReviewerId: ctx.session.userId,
        overrideReason: input.overrideReason,
        decidedAt: new Date(),
      },
    });

    await recordAuditLog({
      tenantId: ctx.tenant.id,
      actorUserId: ctx.session.userId,
      action: input.decision === "ACCEPTED" ? "AI_DECISION_APPROVED" : "AI_DECISION_OVERRIDDEN",
      targetType: "AIRun",
      targetId: run.id,
      metadata: { claimId: id, overrideReason: input.overrideReason },
    });

    return NextResponse.json({ aiRun: updated });
  } catch (err) {
    return toApiResponse(err);
  }
}
