import { NextRequest, NextResponse } from "next/server";
import { toApiResponse, ApiError } from "@/lib/api-error";
import { parseJsonBody } from "@/lib/api-handler";
import { requireTenantContext, requireRole } from "@/server/tenant-context";
import {
  claimantRequestSchema,
  createClaimantRequest,
  listClaimantRequests,
  ClaimantRequestError,
} from "@/services/claimant-request-service";
import { getClaimForTenant } from "@/services/claim-service";

const STAFF = ["TENANT_ADMIN", "MANAGER", "CLAIMS_AGENT"] as const;

/** Questions sent to the claimant for this claim, with their status. */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const ctx = await requireTenantContext();
    requireRole(ctx, [...STAFF, "AUDITOR", "VIEWER"]);
    await getClaimForTenant(ctx.tenant.id, id);
    return NextResponse.json({ requests: await listClaimantRequests(ctx.tenant.id, id) });
  } catch (err) {
    return toApiResponse(err);
  }
}

/** Sends a question to the person who reported the claim (e-mail with an answer link). */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const ctx = await requireTenantContext();
    requireRole(ctx, [...STAFF]);
    const input = await parseJsonBody(req, claimantRequestSchema);
    const request = await createClaimantRequest(ctx.tenant.id, id, { userId: ctx.session.userId, role: ctx.membership.role }, input);
    return NextResponse.json({ request }, { status: 201 });
  } catch (err) {
    if (err instanceof ClaimantRequestError) return toApiResponse(new ApiError(409, err.code, err.message));
    return toApiResponse(err);
  }
}
