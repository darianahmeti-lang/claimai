import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { toApiResponse } from "@/lib/api-error";
import { parseJsonBody } from "@/lib/api-handler";
import { requireTenantContext, requireRole } from "@/server/tenant-context";
import { recordAiDecision } from "@/services/ai-decision-service";

const schema = z.object({
  decision: z.enum(["ACCEPTED", "OVERRIDDEN"]),
  overrideReason: z.string().trim().max(1000).optional(),
});

/**
 * Human-in-the-loop decision on an AI run (spec §13, §105-106); the rules
 * live in recordAiDecision (src/services/ai-decision-service.ts).
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string; runId: string }> }) {
  try {
    const { id, runId } = await params;
    const ctx = await requireTenantContext();
    requireRole(ctx, ["TENANT_ADMIN", "MANAGER", "CLAIMS_AGENT"]);

    const input = await parseJsonBody(req, schema);
    const aiRun = await recordAiDecision(ctx.tenant.id, id, runId, ctx.session.userId, input);
    return NextResponse.json({ aiRun });
  } catch (err) {
    return toApiResponse(err);
  }
}
