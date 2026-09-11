import { NextRequest, NextResponse } from "next/server";
import { toApiResponse } from "@/lib/api-error";
import { requireTenantContext, requireRole } from "@/server/tenant-context";
import { retryClaimNotificationEmail } from "@/services/email-service";

/** Manual "retry email" action shown when a claim's notification email failed (spec §185). */
export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const ctx = await requireTenantContext();
    requireRole(ctx, ["TENANT_ADMIN", "MANAGER", "CLAIMS_AGENT"]);
    await retryClaimNotificationEmail(ctx.tenant.id, id);
    return NextResponse.json({ queued: true });
  } catch (err) {
    return toApiResponse(err);
  }
}
