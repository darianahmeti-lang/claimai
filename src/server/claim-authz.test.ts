import { describe, it, expect } from "vitest";
import { assertClaimAccessible, STAFF_ROLES, READ_ONLY_ROLES, UPLOAD_ROLES } from "@/server/claim-authz";
import { ForbiddenError, type TenantContext } from "@/server/tenant-context";
import type { Role } from "@prisma/client";

/** Policyholders reach only their own claim; staff any claim of the tenant (tenant is checked before). */
function ctx(role: Role, userId = "user-1"): TenantContext {
  return { session: { userId } as TenantContext["session"], membership: { role } as TenantContext["membership"], tenant: {} as TenantContext["tenant"] };
}
const claim = (customerUserId: string | null) => ({ customer: { userId: customerUserId } }) as Parameters<typeof assertClaimAccessible>[1];

describe("assertClaimAccessible", () => {
  it("lets every staff and read-only role through", () => {
    for (const role of [...STAFF_ROLES, ...READ_ONLY_ROLES]) {
      expect(() => assertClaimAccessible(ctx(role), claim("someone-else"))).not.toThrow();
    }
  });

  it("lets a policyholder open their own claim", () => {
    expect(() => assertClaimAccessible(ctx("CUSTOMER", "u-7"), claim("u-7"))).not.toThrow();
  });

  it("refuses a policyholder another person's claim, and a claim with no portal user", () => {
    expect(() => assertClaimAccessible(ctx("CUSTOMER", "u-7"), claim("u-8"))).toThrow(ForbiddenError);
    expect(() => assertClaimAccessible(ctx("CUSTOMER", "u-7"), claim(null))).toThrow(ForbiddenError);
  });
});

describe("role groups", () => {
  it("never let read-only roles upload or write", () => {
    for (const role of READ_ONLY_ROLES) expect(UPLOAD_ROLES as readonly string[]).not.toContain(role);
  });

  it("keep staff and read-only roles apart", () => {
    for (const role of READ_ONLY_ROLES) expect(STAFF_ROLES as readonly string[]).not.toContain(role);
    expect(STAFF_ROLES as readonly string[]).not.toContain("CUSTOMER");
  });
});
