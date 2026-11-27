import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { toApiResponse, ApiError } from "@/lib/api-error";
import { parseJsonBody } from "@/lib/api-handler";
import { requireTenantContext, requireRole } from "@/server/tenant-context";
import { createDeletionRequest, PrivacyTargetNotFoundError, PrivacyRequestRefusedError } from "@/services/privacy-service";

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
    if (!targetId) throw new ApiError(400, "TARGET_ID_REQUIRED", "targetId ist für diesen Typ erforderlich.");

    // Only self-account deletion is available to every role; anything
    // broader requires staff privileges.
    if (input.targetType !== "ACCOUNT") {
      requireRole(ctx, ["TENANT_ADMIN"]);
    }

    const request = await createDeletionRequest(ctx.tenant.id, ctx.session.userId, input.targetType, targetId);
    return NextResponse.json({ request });
  } catch (err) {
    if (err instanceof PrivacyTargetNotFoundError) return toApiResponse(new ApiError(404, err.code, err.message));
    if (err instanceof PrivacyRequestRefusedError) return toApiResponse(new ApiError(409, err.code, err.message));
    return toApiResponse(err);
  }
}
