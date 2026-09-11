import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { toApiResponse } from "@/lib/api-error";
import { parseJsonBody } from "@/lib/api-handler";
import { requireTenantContext, requireRole } from "@/server/tenant-context";
import { createDeletionRequest } from "@/services/privacy-service";

const schema = z.object({
  targetType: z.enum(["ACCOUNT", "CUSTOMER", "CLAIM", "DOCUMENT"]),
  // Ignored for ACCOUNT (always the caller's own id — never trust a
  // client-supplied id for self-deletion); required for everything else.
  targetId: z.string().uuid().optional(),
});

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireTenantContext();
    const input = await parseJsonBody(req, schema);

    const targetId = input.targetType === "ACCOUNT" ? ctx.session.userId : input.targetId;
    if (!targetId) throw new Error("targetId is required for this targetType.");

    // Only self-account deletion is available to every role; anything
    // broader requires staff privileges.
    if (input.targetType !== "ACCOUNT") {
      requireRole(ctx, ["TENANT_ADMIN"]);
    }

    const request = await createDeletionRequest(ctx.tenant.id, ctx.session.userId, input.targetType, targetId);
    return NextResponse.json({ request });
  } catch (err) {
    return toApiResponse(err);
  }
}
