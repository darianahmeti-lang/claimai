import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { toApiResponse } from "@/lib/api-error";
import { parseJsonBody } from "@/lib/api-handler";
import { requireTenantContext, requireRole } from "@/server/tenant-context";
import { reviewFinding } from "@/services/finding-review-service";

const schema = z.object({
  findingIndex: z.number().int().min(0).max(1000),
  decision: z.enum(["CONFIRMED", "DISMISSED"]),
  reason: z.string().trim().max(1000).optional(),
});

/** Confirm or dismiss one finding of an analysis run (staff who handle claims). */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string; runId: string }> }) {
  try {
    const { id, runId } = await params;
    const ctx = await requireTenantContext();
    requireRole(ctx, ["TENANT_ADMIN", "MANAGER", "CLAIMS_AGENT"]);
    const input = await parseJsonBody(req, schema);
    const review = await reviewFinding(ctx.tenant.id, id, runId, ctx.session.userId, input);
    return NextResponse.json({ review });
  } catch (err) {
    return toApiResponse(err);
  }
}
