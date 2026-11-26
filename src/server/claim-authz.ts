import type { Claim, Customer } from "@prisma/client";
import { ForbiddenError, type TenantContext } from "@/server/tenant-context";

/**
 * Customer-role defense in depth (spec §19, §71, §134): even though the
 * claim was already scoped to the current tenant, a CUSTOMER must also be
 * the claim's own customer — never just "any customer in this tenant".
 */
export function assertClaimAccessible(ctx: TenantContext, claim: Claim & { customer: Customer }): void {
  if (ctx.membership.role !== "CUSTOMER") return;
  if (claim.customer.userId !== ctx.session.userId) {
    throw new ForbiddenError("You do not have access to this claim.");
  }
}

export const STAFF_ROLES = ["TENANT_ADMIN", "MANAGER", "CLAIMS_AGENT"] as const;
export const READ_ONLY_ROLES = ["AUDITOR", "VIEWER"] as const;

/** Roles that may add documents and messages to a claim (a CUSTOMER only to their own). */
export const UPLOAD_ROLES = ["TENANT_ADMIN", "MANAGER", "CLAIMS_AGENT", "CUSTOMER"] as const;
