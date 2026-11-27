import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import crypto from "node:crypto";

/**
 * requireTenantContext is the single place where a request gets its tenant.
 * These tests pin down that the tenant comes from the session's own active
 * memberships and never from what the client sends (the active-tenant
 * cookie only chooses among them), that suspended tenants and inactive
 * memberships are refused, and that the tenant's MFA policy is enforced.
 * The request is supplied through a mocked next/headers.
 */
const request = { session: "", activeTenant: "", authorization: "" };
vi.mock("next/headers", () => ({
  headers: async () => new Headers(request.authorization ? { authorization: request.authorization } : {}),
  cookies: async () => ({
    get: (name: string) => {
      if (name === "claimai_session" && request.session) return { value: request.session };
      if (name === "claimai_active_tenant" && request.activeTenant) return { value: request.activeTenant };
      return undefined;
    },
  }),
}));

const { prisma } = await import("@/lib/prisma");
const { createSession } = await import("@/security/session");
const { requireTenantContext, requireRole, requireSuperAdmin, listMembershipsForUser, ForbiddenError, UnauthorizedError } = await import(
  "@/server/tenant-context"
);
const { MfaRequiredError } = await import("@/server/mfa-policy");

describe("requireTenantContext (integration)", () => {
  const suffix = crypto.randomUUID().slice(0, 8);
  const tenants: string[] = [];
  const users: string[] = [];
  let a: string, b: string, foreign: string, suspended: string, strict: string;

  async function tenant(label: string, data: { status?: "ACTIVE" | "SUSPENDED"; requireMfa?: boolean } = {}) {
    const t = await prisma.tenant.create({ data: { name: `Ctx ${label} ${suffix}`, slug: `ctx-${label}-${suffix}`, ...data } });
    tenants.push(t.id);
    return t.id;
  }
  async function user(label: string, globalRole: "USER" | "SUPER_ADMIN" = "USER") {
    const u = await prisma.user.create({ data: { email: `ctx-${label}-${suffix}@example.invalid`, passwordHash: "unused", globalRole } });
    users.push(u.id);
    return u.id;
  }
  async function signIn(userId: string, opts: { mfaVerified?: boolean } = {}) {
    request.session = (await createSession({ userId, mfaVerified: opts.mfaVerified ?? false })).token;
  }

  beforeAll(async () => {
    a = await tenant("a");
    b = await tenant("b");
    foreign = await tenant("foreign");
    suspended = await tenant("suspended", { status: "SUSPENDED" });
    strict = await tenant("strict", { requireMfa: true });
  });

  afterAll(async () => {
    await prisma.session.deleteMany({ where: { userId: { in: users } } });
    await prisma.membership.deleteMany({ where: { userId: { in: users } } });
    await prisma.user.deleteMany({ where: { id: { in: users } } });
    await prisma.tenant.deleteMany({ where: { id: { in: tenants } } });
    await prisma.$disconnect();
  });

  it("refuses a request without a session", async () => {
    request.session = "";
    request.authorization = "";
    await expect(requireTenantContext()).rejects.toBeInstanceOf(UnauthorizedError);
  });

  it("tells an API key it is on an endpoint that needs a person", async () => {
    request.session = "";
    request.authorization = "Bearer clm_test_irrelevant";
    const err = await requireTenantContext().catch((e) => e);
    request.authorization = "";
    expect(err).toBeInstanceOf(ForbiddenError);
    expect(err.publicMessage).toMatch(/API-Key/);
  });

  it("refuses a person without an active membership; invited and disabled ones do not count", async () => {
    const u = await user("nomember");
    await prisma.membership.create({ data: { userId: u, tenantId: a, role: "CLAIMS_AGENT", status: "INVITED" } });
    await prisma.membership.create({ data: { userId: u, tenantId: b, role: "CLAIMS_AGENT", status: "DISABLED" } });
    await signIn(u);
    await expect(requireTenantContext()).rejects.toBeInstanceOf(ForbiddenError);
    expect(await listMembershipsForUser(u)).toEqual([]);
  });

  it("uses the active-tenant cookie only to choose among the person's own tenants", async () => {
    const u = await user("two");
    await prisma.membership.create({ data: { userId: u, tenantId: a, role: "CLAIMS_AGENT", status: "ACTIVE" } });
    await prisma.membership.create({ data: { userId: u, tenantId: b, role: "MANAGER", status: "ACTIVE" } });
    await signIn(u);

    request.activeTenant = b;
    const inB = await requireTenantContext();
    expect(inB.tenant.id).toBe(b);
    expect(inB.membership.role).toBe("MANAGER");

    // A tenant the person does not belong to falls back to their own first tenant.
    request.activeTenant = foreign;
    const fallback = await requireTenantContext();
    expect(fallback.tenant.id).toBe(a);
    expect(fallback.tenant.id).not.toBe(foreign);
    request.activeTenant = "";
  });

  it("does not let a disabled membership be chosen through the cookie", async () => {
    const u = await user("disabledpick");
    await prisma.membership.create({ data: { userId: u, tenantId: a, role: "CLAIMS_AGENT", status: "ACTIVE" } });
    await prisma.membership.create({ data: { userId: u, tenantId: b, role: "TENANT_ADMIN", status: "DISABLED" } });
    await signIn(u);
    request.activeTenant = b;
    const ctx = await requireTenantContext();
    request.activeTenant = "";
    expect(ctx.tenant.id).toBe(a);
    expect(ctx.membership.role).toBe("CLAIMS_AGENT");
  });

  it("refuses a suspended tenant", async () => {
    const u = await user("suspended");
    await prisma.membership.create({ data: { userId: u, tenantId: suspended, role: "TENANT_ADMIN", status: "ACTIVE" } });
    await signIn(u);
    const err = await requireTenantContext().catch((e) => e);
    expect(err).toBeInstanceOf(ForbiddenError);
    expect(err.publicMessage).toMatch(/gesperrt/);
  });

  it("enforces the tenant's MFA policy, in every tenant of that person", async () => {
    const u = await user("mfa");
    await prisma.membership.create({ data: { userId: u, tenantId: a, role: "CLAIMS_AGENT", status: "ACTIVE" } });
    await prisma.membership.create({ data: { userId: u, tenantId: strict, role: "VIEWER", status: "ACTIVE" } });
    await signIn(u, { mfaVerified: false });
    // Even when working in tenant A, which has no MFA policy of its own.
    request.activeTenant = a;
    await expect(requireTenantContext()).rejects.toBeInstanceOf(MfaRequiredError);
    await signIn(u, { mfaVerified: true });
    expect((await requireTenantContext()).tenant.id).toBe(a);
    request.activeTenant = "";
  });

  it("requireRole lets listed roles through and refuses the rest", async () => {
    const u = await user("role");
    await prisma.membership.create({ data: { userId: u, tenantId: a, role: "VIEWER", status: "ACTIVE" } });
    await signIn(u);
    const ctx = await requireTenantContext();
    expect(() => requireRole(ctx, ["VIEWER", "AUDITOR"])).not.toThrow();
    expect(() => requireRole(ctx, ["TENANT_ADMIN", "MANAGER", "CLAIMS_AGENT"])).toThrow(ForbiddenError);
    expect(() => requireRole(ctx, [])).toThrow(ForbiddenError);
  });

  it("requireSuperAdmin refuses everyone but a super admin", async () => {
    request.session = "";
    await expect(requireSuperAdmin()).rejects.toBeInstanceOf(UnauthorizedError);
    const admin = await user("tenantadmin");
    await prisma.membership.create({ data: { userId: admin, tenantId: a, role: "TENANT_ADMIN", status: "ACTIVE" } });
    await signIn(admin);
    await expect(requireSuperAdmin()).rejects.toBeInstanceOf(ForbiddenError);
    const sa = await user("superadmin", "SUPER_ADMIN");
    await signIn(sa, { mfaVerified: true });
    expect((await requireSuperAdmin()).userId).toBe(sa);
  });
});
