import { describe, it, expect, vi, beforeEach } from "vitest";

let adminRequired = true;
vi.mock("@/lib/config", () => ({ adminMfaRequired: () => adminRequired }));

const { mfaRequirement, sessionMeetsMfa } = await import("@/server/mfa-policy");

const member = (role: "TENANT_ADMIN" | "MANAGER" | "CLAIMS_AGENT" | "VIEWER", requireMfa = false) => ({
  role,
  tenant: { requireMfa },
});

describe("who must use a second factor", () => {
  beforeEach(() => {
    adminRequired = true;
  });

  it("super admins and tenant admins, while the admin requirement is on", () => {
    expect(mfaRequirement({ globalRole: "SUPER_ADMIN", memberships: [] })).toBe("ADMIN");
    expect(mfaRequirement({ globalRole: "USER", memberships: [member("TENANT_ADMIN")] })).toBe("ADMIN");
    expect(mfaRequirement({ globalRole: "USER", memberships: [member("MANAGER"), member("CLAIMS_AGENT")] })).toBeNull();
  });

  it("an admin anywhere needs it everywhere — switching tenant cannot step around it", () => {
    expect(mfaRequirement({ globalRole: "USER", memberships: [member("CLAIMS_AGENT"), member("TENANT_ADMIN")] })).toBe("ADMIN");
  });

  it("nobody by role while the admin requirement is off (development default)", () => {
    adminRequired = false;
    expect(mfaRequirement({ globalRole: "SUPER_ADMIN", memberships: [member("TENANT_ADMIN")] })).toBeNull();
  });

  it("every member of a tenant that requires it, whatever the role or environment", () => {
    adminRequired = false;
    expect(mfaRequirement({ globalRole: "USER", memberships: [member("VIEWER", true)] })).toBe("TENANT_POLICY");
    expect(mfaRequirement({ globalRole: "USER", memberships: [member("VIEWER"), member("CLAIMS_AGENT", true)] })).toBe("TENANT_POLICY");
  });
});

describe("which sessions meet it", () => {
  it("one opened with ClaimAI's code, or through the customer's SSO", () => {
    expect(sessionMeetsMfa({ mfaVerified: true, authMethod: "password" })).toBe(true);
    expect(sessionMeetsMfa({ mfaVerified: false, authMethod: "sso" })).toBe(true);
  });

  it("not a password-only session", () => {
    expect(sessionMeetsMfa({ mfaVerified: false, authMethod: "password" })).toBe(false);
  });
});
