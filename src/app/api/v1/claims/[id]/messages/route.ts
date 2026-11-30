import { NextRequest, NextResponse } from "next/server";
import { toApiResponse } from "@/lib/api-error";
import { parseJsonBody } from "@/lib/api-handler";
import { requireTenantContext, requireRole } from "@/server/tenant-context";
import { assertClaimAccessible, UPLOAD_ROLES } from "@/server/claim-authz";
import { getClaimForTenant, customerClaimView } from "@/services/claim-service";
import { createMessageSchema, createMessage } from "@/services/message-service";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const ctx = await requireTenantContext();
    const claim = await getClaimForTenant(ctx.tenant.id, id);
    assertClaimAccessible(ctx, claim);

    // A policyholder gets the same allow-listed messages as in the claim view: no staff names or ids.
    const messages = ctx.membership.role === "CUSTOMER" ? customerClaimView(claim).messages : claim.messages;
    return NextResponse.json({ messages });
  } catch (err) {
    return toApiResponse(err);
  }
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const ctx = await requireTenantContext();
    // Auditors and viewers read; they do not write to the claimant or the file.
    requireRole(ctx, [...UPLOAD_ROLES]);
    const claim = await getClaimForTenant(ctx.tenant.id, id);
    assertClaimAccessible(ctx, claim);

    const input = await parseJsonBody(req, createMessageSchema);
    const authorType = ctx.membership.role === "CUSTOMER" ? "CUSTOMER" : "AGENT";
    const message = await createMessage(ctx.tenant.id, id, authorType, ctx.session.userId, {
      ...input,
      visibility: authorType === "CUSTOMER" ? "CUSTOMER" : input.visibility,
    });

    return NextResponse.json({ message }, { status: 201 });
  } catch (err) {
    return toApiResponse(err);
  }
}
