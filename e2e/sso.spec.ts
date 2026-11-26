import { test, expect, request, type APIRequestContext, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import crypto from "node:crypto";
import { clientForUser } from "./helpers";
import { startMockOidcProvider, type MockOidcProvider } from "./support/mock-oidc";

const prisma = new PrismaClient();

/**
 * Single sign-on through a tenant's identity provider, end to end: the
 * browser goes to a real (mock) OpenID Connect provider and back, the app
 * exchanges the code and validates a signed ID token. What is checked is
 * whom the app lets in, into which tenant, and what it refuses.
 */
test.describe("Single sign-on (OpenID Connect)", () => {
  test.describe.configure({ mode: "serial" });

  const suffix = crypto.randomUUID().slice(0, 8);
  const domain = `sso-${suffix}.example`;
  const at = (local: string, d = domain) => `${local}-${suffix}@${d}`;
  const memberEmail = at("anna");
  let idp: MockOidcProvider;
  let tenantId: string;
  let superAdmin: APIRequestContext;
  let tenantAdmin: APIRequestContext;
  const userIds: string[] = [];

  async function user(email: string, extra: Record<string, unknown> = {}) {
    const u = await prisma.user.create({ data: { email, passwordHash: "unused", emailVerifiedAt: new Date(), ...extra } });
    userIds.push(u.id);
    return u;
  }

  async function configure(patch: Record<string, unknown> = {}) {
    return superAdmin.put(`/api/v1/admin/tenants/${tenantId}/sso`, {
      data: {
        enabled: true,
        issuerUrl: idp.issuer,
        clientId: idp.clientId,
        emailDomains: [domain],
        enforceSso: false,
        autoProvision: false,
        defaultRole: "VIEWER",
        ...patch,
      },
    });
  }

  async function ssoLogin(page: Page, email: string) {
    await page.goto("/login");
    await page.getByLabel("E-Mail").fill(email);
    await page.getByRole("button", { name: "Mit Firmenkonto anmelden" }).click();
    await page.waitForURL(/\/(app\/dashboard|login\?sso_error=)/);
  }

  async function anonymous(baseURL: string | undefined) {
    const ctx = await request.newContext({ baseURL });
    await ctx.get("/login");
    const csrf = (await ctx.storageState()).cookies.find((c) => c.name === "claimai_csrf")?.value ?? "";
    return { ctx, headers: { "x-csrf-token": csrf } };
  }

  test.beforeAll(async ({ baseURL }) => {
    idp = await startMockOidcProvider();
    tenantId = (await prisma.tenant.create({ data: { name: `SSO E2E ${suffix}`, slug: `sso-e2e-${suffix}` } })).id;

    const root = await user(at("root", "claimai-admin.example"), { globalRole: "SUPER_ADMIN" });
    superAdmin = await clientForUser(baseURL, prisma, root.id);

    const admin = await user(at("tenantadmin"));
    await prisma.membership.create({ data: { userId: admin.id, tenantId, role: "TENANT_ADMIN" } });
    tenantAdmin = await clientForUser(baseURL, prisma, admin.id);

    const member = await user(memberEmail);
    await prisma.membership.create({ data: { userId: member.id, tenantId, role: "CLAIMS_AGENT" } });

    const res = await configure({ clientSecret: idp.clientSecret });
    expect(res.status(), await res.text()).toBe(200);
  });

  test.afterAll(async () => {
    const created = await prisma.user.findMany({ where: { email: { endsWith: `@${domain}` } }, select: { id: true } });
    const ids = [...new Set([...userIds, ...created.map((u) => u.id)])];
    await prisma.session.deleteMany({ where: { userId: { in: ids } } });
    await prisma.auditLog.deleteMany({ where: { tenantId } });
    await prisma.membership.deleteMany({ where: { userId: { in: ids } } });
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
    await prisma.tenant.deleteMany({ where: { id: tenantId } });
    await prisma.$disconnect();
    await idp?.close();
  });

  test("a super admin configures the provider, and the client secret never comes back", async () => {
    const res = await superAdmin.get(`/api/v1/admin/tenants/${tenantId}/sso`);
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(body.connection).toMatchObject({ enabled: true, issuerUrl: idp.issuer, emailDomains: [domain], hasClientSecret: true });
    expect(body.redirectUri).toMatch(/\/api\/v1\/auth\/sso\/callback$/);
    expect(JSON.stringify(body)).not.toContain(idp.clientSecret);
  });

  test("a tenant admin cannot configure SSO — the domains decide whom a provider may sign in", async () => {
    expect((await tenantAdmin.get(`/api/v1/admin/tenants/${tenantId}/sso`)).status()).toBe(403);
    expect((await tenantAdmin.put(`/api/v1/admin/tenants/${tenantId}/sso`, { data: {} })).status()).toBe(403);
  });

  test("an existing member signs in with the company account and lands in the tenant", async ({ page }) => {
    await ssoLogin(page, memberEmail);
    await expect(page).toHaveURL(/\/app\/dashboard$/);

    const member = await prisma.user.findUniqueOrThrow({ where: { email: memberEmail } });
    expect(await prisma.session.count({ where: { userId: member.id, revokedAt: null } })).toBeGreaterThan(0);
    const login = await prisma.auditLog.findFirst({ where: { tenantId, actorUserId: member.id, action: "USER_LOGIN" } });
    expect(login?.metadata).toMatchObject({ method: "sso" });

    // The protocol, as the provider saw it: PKCE with S256, a nonce, the
    // address as login hint, and the verifier presented at the token endpoint.
    const authorize = idp.log.findLast((e) => e.path === "/authorize")!.params;
    expect(authorize).toMatchObject({ code_challenge_method: "S256", login_hint: memberEmail, scope: "openid email profile" });
    expect(authorize.nonce).toBeTruthy();
    expect(idp.log.findLast((e) => e.path === "/token")!.params.code_verifier).toBeTruthy();
  });

  test("a provider asserting an address outside the tenant's domains is refused", async ({ page }) => {
    const intruder = at("ceo", `other-${suffix}.example`);
    idp.signInNext({ email: intruder });
    await ssoLogin(page, at("someone"));
    await expect(page).toHaveURL(/sso_error=DOMAIN_NOT_ALLOWED/);
    await expect(page.getByText("nicht freigegeben")).toBeVisible();
    expect(await prisma.user.findUnique({ where: { email: intruder } })).toBeNull();
    const failure = await prisma.auditLog.findFirst({ where: { tenantId, action: "FAILED_LOGIN" }, orderBy: { createdAt: "desc" } });
    expect(failure?.metadata).toMatchObject({ stage: "sso", code: "DOMAIN_NOT_ALLOWED" });
  });

  test("a super admin is never signed in through a tenant's provider", async ({ page }) => {
    const rootInDomain = await user(at("platform"), { globalRole: "SUPER_ADMIN" });
    await ssoLogin(page, rootInDomain.email);
    await expect(page).toHaveURL(/sso_error=SUPER_ADMIN_NOT_ALLOWED/);
    expect(await prisma.session.count({ where: { userId: rootInDomain.id } })).toBe(0);
  });

  test("an unknown address is refused until auto-provisioning is on, then created with the default role", async ({ page }) => {
    const newcomer = at("newcomer");
    await ssoLogin(page, newcomer);
    await expect(page).toHaveURL(/sso_error=NOT_A_MEMBER/);
    expect(await prisma.user.findUnique({ where: { email: newcomer } })).toBeNull();

    // No client secret in the update: the stored one is kept.
    expect((await configure({ autoProvision: true, defaultRole: "CLAIMS_AGENT" })).status()).toBe(200);
    idp.signInNext({ email: newcomer, given_name: "Neu", family_name: "Kollegin" });
    await ssoLogin(page, newcomer);
    await expect(page).toHaveURL(/\/app\/dashboard$/);

    const created = await prisma.user.findUniqueOrThrow({ where: { email: newcomer }, include: { memberships: true } });
    expect(created).toMatchObject({ firstName: "Neu", lastName: "Kollegin" });
    expect(created.memberships).toEqual([expect.objectContaining({ tenantId, role: "CLAIMS_AGENT", status: "ACTIVE" })]);
    expect((await configure({ autoProvision: false })).status()).toBe(200);
  });

  test("a callback without this browser's login state is refused", async ({ page }) => {
    await page.goto("/api/v1/auth/sso/callback?code=forged&state=forged");
    await expect(page).toHaveURL(/sso_error=STATE_INVALID/);
    await expect(page.getByText("abgelaufen oder ungültig")).toBeVisible();
  });

  test("a provider declining the login is reported plainly, not as an internal error", async ({ page }) => {
    idp.signInNext({ error: "access_denied" });
    await ssoLogin(page, at("declined"));
    await expect(page).toHaveURL(/sso_error=PROVIDER_ERROR/);
    await expect(page.getByText("Identity-Provider hat die Anmeldung nicht bestätigt")).toBeVisible();
  });

  test("starting SSO for a domain without a connection is answered with 404 and a German message", async ({ baseURL }) => {
    const { ctx, headers } = await anonymous(baseURL);
    const res = await ctx.post("/api/v1/auth/sso/start", { data: { email: "someone@no-sso.example" }, headers });
    expect(res.status()).toBe(404);
    expect((await res.json()).error).toMatchObject({ code: "NOT_CONFIGURED", message: expect.stringContaining("keine Anmeldung") });
  });

  test("enforced SSO refuses password login for the domain — super admins excepted", async ({ baseURL }) => {
    expect((await configure({ enforceSso: true })).status()).toBe(200);
    try {
      const { ctx, headers } = await anonymous(baseURL);
      const member = await ctx.post("/api/v1/auth/login", { data: { email: memberEmail, password: "irrelevant" }, headers });
      expect(member.status()).toBe(403);
      expect((await member.json()).error.code).toBe("SSO_REQUIRED");

      const root = await ctx.post("/api/v1/auth/login", { data: { email: at("platform"), password: "wrong" }, headers });
      expect(root.status()).toBe(401);
    } finally {
      expect((await configure({ enforceSso: false })).status()).toBe(200);
    }
  });
});
