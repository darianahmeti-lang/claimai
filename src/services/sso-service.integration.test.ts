import { describe, it, expect, beforeAll, afterAll } from "vitest";
import crypto from "node:crypto";
import type { TenantSsoConnection } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { closeAllQueues } from "@/jobs/queue";
import {
  SsoConfigError,
  SsoError,
  assertSafeProviderUrl,
  describeConnection,
  emailFromClaims,
  normalizeDomains,
  resolveSsoUser,
  saveSsoConnection,
} from "@/services/sso-service";
import { openSecret } from "@/security/secret-box";

/**
 * Who a tenant's identity provider may sign in, against a real database.
 * The code exchange with a provider is covered end to end in
 * e2e/sso.spec.ts; these tests drive what happens once its claims are
 * verified.
 */
describe("SSO (integration)", () => {
  const suffix = crypto.randomUUID().slice(0, 8);
  const domain = `sso-int-${suffix}.example`;
  const otherDomain = `sso-int-other-${suffix}.example`;
  const tenantIds: string[] = [];
  const userIds: string[] = [];
  let tenantId: string;
  let otherTenantId: string;
  let adminId: string;
  let conn: TenantSsoConnection;

  const at = (local: string, d = domain) => `${local}-${suffix}@${d}`;
  const claims = (email: string, extra: Record<string, unknown> = {}) => ({ sub: `sub-${email}`, email, ...extra });

  async function user(email: string, extra: Record<string, unknown> = {}) {
    const u = await prisma.user.create({ data: { email, passwordHash: "unused", ...extra } });
    userIds.push(u.id);
    return u;
  }

  async function withConnection(patch: Partial<TenantSsoConnection>) {
    conn = await prisma.tenantSsoConnection.update({ where: { id: conn.id }, data: patch });
    return conn;
  }

  beforeAll(async () => {
    tenantId = (await prisma.tenant.create({ data: { name: `SSO ${suffix}`, slug: `sso-int-${suffix}` } })).id;
    otherTenantId = (await prisma.tenant.create({ data: { name: `SSO B ${suffix}`, slug: `sso-int-b-${suffix}` } })).id;
    tenantIds.push(tenantId, otherTenantId);
    adminId = (await user(at("superadmin", "admin.example"), { globalRole: "SUPER_ADMIN" })).id;
    conn = await saveSsoConnection(
      tenantId,
      {
        enabled: false,
        issuerUrl: "http://127.0.0.1:4999",
        clientId: "claimai",
        clientSecret: "client-secret",
        emailDomains: [domain],
        enforceSso: false,
        autoProvision: false,
        defaultRole: "VIEWER",
      },
      adminId,
    );
  });

  afterAll(async () => {
    await prisma.auditLog.deleteMany({ where: { tenantId: { in: tenantIds } } });
    await prisma.membership.deleteMany({ where: { tenantId: { in: tenantIds } } });
    const created = await prisma.user.findMany({ where: { email: { endsWith: `@${domain}` } }, select: { id: true } });
    await prisma.user.deleteMany({ where: { id: { in: [...userIds, ...created.map((u) => u.id)] } } });
    await prisma.tenant.deleteMany({ where: { id: { in: tenantIds } } });
    await closeAllQueues();
  });

  async function refusal(promise: Promise<unknown>) {
    const err = await promise.then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(SsoError);
    return (err as SsoError).code;
  }

  describe("which addresses the provider may sign in", () => {
    it("refuses an address outside the connection's domains — even one that has an account", async () => {
      const outsider = await user(at("outsider", otherDomain));
      expect(await refusal(resolveSsoUser(conn, claims(outsider.email)))).toBe("DOMAIN_NOT_ALLOWED");
    });

    it("never signs in a super admin, even with an address in the domain", async () => {
      const root = await user(at("root"), { globalRole: "SUPER_ADMIN" });
      await prisma.membership.create({ data: { userId: root.id, tenantId, role: "TENANT_ADMIN" } });
      expect(await refusal(resolveSsoUser(conn, claims(root.email)))).toBe("SUPER_ADMIN_NOT_ALLOWED");
    });

    it("refuses when the provider sends no usable, verified address", async () => {
      expect(await refusal(resolveSsoUser(conn, { sub: "x" }))).toBe("EMAIL_MISSING");
      expect(await refusal(resolveSsoUser(conn, claims(at("u"), { email_verified: false })))).toBe("EMAIL_MISSING");
    });

    it("reads Entra ID's preferred_username when email is absent, and lower-cases it", () => {
      expect(emailFromClaims({ sub: "x", preferred_username: "Anna.Muster@Firma.CH" })).toBe("anna.muster@firma.ch");
      expect(emailFromClaims({ sub: "x", preferred_username: "not-an-address" })).toBeNull();
    });
  });

  describe("existing accounts", () => {
    it("signs in an active member without creating anything", async () => {
      const member = await user(at("member"));
      await prisma.membership.create({ data: { userId: member.id, tenantId, role: "CLAIMS_AGENT" } });
      const result = await resolveSsoUser(conn, claims(member.email));
      expect(result).toEqual({ userId: member.id, tenantId });
      expect(await prisma.membership.count({ where: { userId: member.id } })).toBe(1);
    });

    it("refuses an account without membership in the tenant unless auto-provisioning is on", async () => {
      const stranger = await user(at("stranger"));
      expect(await refusal(resolveSsoUser(conn, claims(stranger.email)))).toBe("NOT_A_MEMBER");

      await withConnection({ autoProvision: true, defaultRole: "CLAIMS_AGENT" });
      await resolveSsoUser(conn, claims(stranger.email));
      const m = await prisma.membership.findUniqueOrThrow({ where: { userId_tenantId: { userId: stranger.id, tenantId } } });
      expect(m).toMatchObject({ role: "CLAIMS_AGENT", status: "ACTIVE" });
      await withConnection({ autoProvision: false, defaultRole: "VIEWER" });
    });

    it("activates an invited membership — the provider proved control of the address", async () => {
      const invited = await user(at("invited"));
      await prisma.membership.create({
        data: { userId: invited.id, tenantId, role: "MANAGER", status: "INVITED", inviteTokenHash: `h-${suffix}`, inviteExpiresAt: new Date(Date.now() + 3600_000) },
      });
      await resolveSsoUser(conn, claims(invited.email));
      const m = await prisma.membership.findUniqueOrThrow({ where: { userId_tenantId: { userId: invited.id, tenantId } } });
      expect(m).toMatchObject({ status: "ACTIVE", role: "MANAGER", inviteTokenHash: null });
      expect(m.acceptedAt).not.toBeNull();
    });

    it("refuses a disabled membership and a deleted account", async () => {
      const disabled = await user(at("disabled"));
      await prisma.membership.create({ data: { userId: disabled.id, tenantId, role: "VIEWER", status: "DISABLED" } });
      expect(await refusal(resolveSsoUser(conn, claims(disabled.email)))).toBe("ACCOUNT_DISABLED");

      const gone = await user(at("gone"), { deletedAt: new Date() });
      expect(await refusal(resolveSsoUser(conn, claims(gone.email)))).toBe("ACCOUNT_DISABLED");
    });
  });

  describe("new accounts", () => {
    it("are refused while auto-provisioning is off", async () => {
      expect(await refusal(resolveSsoUser(conn, claims(at("newcomer"))))).toBe("NOT_A_MEMBER");
      expect(await prisma.user.findUnique({ where: { email: at("newcomer") } })).toBeNull();
    });

    it("are created with the default role, a verified address and an audit entry when it is on", async () => {
      await withConnection({ autoProvision: true, defaultRole: "VIEWER" });
      const email = at("fresh");
      const { userId } = await resolveSsoUser(conn, claims(email, { given_name: "Anna", family_name: "Muster" }));
      const created = await prisma.user.findUniqueOrThrow({ where: { id: userId }, include: { memberships: true } });
      expect(created).toMatchObject({ email, firstName: "Anna", lastName: "Muster", globalRole: "USER" });
      expect(created.emailVerifiedAt).not.toBeNull();
      expect(created.memberships).toEqual([expect.objectContaining({ tenantId, role: "VIEWER", status: "ACTIVE" })]);
      expect(await prisma.auditLog.count({ where: { tenantId, action: "USER_CREATED", targetId: userId } })).toBe(1);
      await withConnection({ autoProvision: false });
    });
  });

  describe("configuration", () => {
    const base = {
      enabled: false,
      issuerUrl: "http://127.0.0.1:4999",
      clientId: "claimai",
      enforceSso: false,
      autoProvision: false,
      defaultRole: "VIEWER" as const,
    };

    it("gives a domain to one tenant only", async () => {
      const err = await saveSsoConnection(otherTenantId, { ...base, clientSecret: "x", emailDomains: [domain.toUpperCase()] }, adminId).catch((e) => e);
      expect(err).toBeInstanceOf(SsoConfigError);
      expect(err.code).toBe("DOMAIN_TAKEN");
    });

    it("never hands out tenant administration automatically", async () => {
      const err = await saveSsoConnection(otherTenantId, { ...base, clientSecret: "x", emailDomains: [otherDomain], defaultRole: "TENANT_ADMIN" }, adminId).catch((e) => e);
      expect(err.code).toBe("ROLE_NOT_ALLOWED");
    });

    it("requires a client secret on creation and keeps the stored one when an update omits it", async () => {
      const missing = await saveSsoConnection(otherTenantId, { ...base, emailDomains: [otherDomain] }, adminId).catch((e) => e);
      expect(missing.code).toBe("CLIENT_SECRET_REQUIRED");

      const updated = await saveSsoConnection(tenantId, { ...base, emailDomains: [domain], clientId: "renamed" }, adminId);
      expect(updated.clientId).toBe("renamed");
      expect(openSecret("sso-client-secret", updated.clientSecretEncrypted)).toBe("client-secret");
    });

    it("never shows the client secret, and stores it encrypted", async () => {
      const view = describeConnection(conn)!;
      expect(JSON.stringify(view)).not.toContain("client-secret");
      expect(view.hasClientSecret).toBe(true);
      expect(conn.clientSecretEncrypted).not.toContain("client-secret");
    });

    it("normalises domains and rejects what is not one", () => {
      expect(normalizeDomains([" @Firma.CH ", "firma.ch", "zweite-firma.com"])).toEqual(["firma.ch", "zweite-firma.com"]);
      expect(() => normalizeDomains(["firma"])).toThrow(SsoConfigError);
      expect(() => normalizeDomains(["evil.com/path"])).toThrow(SsoConfigError);
      expect(() => normalizeDomains([])).toThrow(SsoConfigError);
    });
  });

  describe("provider addresses", () => {
    it("blocks internal and metadata addresses; a provider on this machine is allowed outside production", async () => {
      await expect(assertSafeProviderUrl("http://10.0.0.5/realms/x")).rejects.toThrow();
      await expect(assertSafeProviderUrl("http://169.254.169.254/latest")).rejects.toThrow();
      await expect(assertSafeProviderUrl("http://127.0.0.1:4999")).resolves.toBeInstanceOf(URL);
    });
  });
});
