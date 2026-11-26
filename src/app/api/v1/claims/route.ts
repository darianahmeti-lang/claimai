import { NextRequest, NextResponse } from "next/server";
import { toApiResponse } from "@/lib/api-error";
import { parseJsonBody } from "@/lib/api-handler";
import { requireTenantContext, requireRole } from "@/server/tenant-context";
import { apiKeyContext } from "@/server/api-key-auth";
import { createClaimSchema, createClaim, listClaims, maybeTriggerClaimAnalysis, customerClaimListItem } from "@/services/claim-service";
import { recordUsage } from "@/services/billing-service";
import type { ClaimStatus } from "@prisma/client";

export async function GET(req: NextRequest) {
  try {
    // A tenant API key reads the tenant's claims like staff do; without
    // one, the signed-in user's session and role decide.
    const api = await apiKeyContext(req);
    const ctx = api ? null : await requireTenantContext();
    const tenantId = api ? api.tenant.id : ctx!.tenant.id;
    const { searchParams } = new URL(req.url);

    const isCustomer = ctx?.membership.role === "CUSTOMER";
    const result = await listClaims(tenantId, {
      // Same rule the single-claim route enforces via assertClaimAccessible.
      restrictToCustomerUserId: isCustomer ? ctx.session.userId : undefined,
      status: (searchParams.get("status") as ClaimStatus) || undefined,
      claimType: searchParams.get("claimType") || undefined,
      // Internal handling fields: filtering on them would reveal them to a policyholder.
      priority: isCustomer ? undefined : searchParams.get("priority") || undefined,
      assignedUserId: isCustomer ? undefined : searchParams.get("assignedUserId") || undefined,
      search: searchParams.get("search") || undefined,
      page: Number(searchParams.get("page")) || undefined,
      pageSize: Number(searchParams.get("pageSize")) || undefined,
    });

    // A policyholder gets the allow-listed fields only, like on the detail route.
    return NextResponse.json(isCustomer ? { ...result, items: result.items.map(customerClaimListItem) } : result);
  } catch (err) {
    return toApiResponse(err);
  }
}

/** Agent-created claim (e.g. phone-reported claims entered by staff). */
export async function POST(req: NextRequest) {
  try {
    const ctx = await requireTenantContext();
    requireRole(ctx, ["TENANT_ADMIN", "MANAGER", "CLAIMS_AGENT"]);

    const input = await parseJsonBody(req, createClaimSchema);
    const { claim } = await createClaim(ctx.tenant.id, input, { userId: ctx.session.userId, source: "AGENT" });
    await recordUsage(ctx.tenant.id, "claimsCreated");
    // No documents attached at creation time in this flow, so analysis can start right away.
    await maybeTriggerClaimAnalysis(ctx.tenant.id, claim.id).catch(() => undefined);

    return NextResponse.json({ claim }, { status: 201 });
  } catch (err) {
    return toApiResponse(err);
  }
}
