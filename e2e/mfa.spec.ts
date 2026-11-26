import { test, expect, request, type APIRequestContext } from "@playwright/test";
import { PrismaClient, type Role } from "@prisma/client";
import crypto from "node:crypto";
import * as OTPAuth from "otpauth";
import { hash } from "@node-rs/argon2";

const prisma = new PrismaClient();

/**
 * Second factor as a requirement rather than an option. These tests run
 * under the development default (admin requirement off), so they drive the
 * tenant switch that requires MFA for every member; the admin rule itself
 * is covered by src/server/mfa-policy.test.ts and the production config
 * gate by src/lib/config.test.ts.
 */
test.describe("MFA requirement", () => {
  test.describe.configure({ mode: "serial" });

  const suffix = crypto.randomUUID().slice(0, 8);
  const password = `Pw-${crypto.randomUUID()}`;
  let tenantId: string;
  const users: Record<string, { id: string; email: string }> = {};
  let admin: APIRequestContext;
  let agentSecret: string;

  async function member(key: string, role: Role, extra: Record<string, unknown> = {}) {
    const email = `e2e-mfa-${key}-${suffix}@example.invalid`;
    const user = await prisma.user.create({
      data: { email, passwordHash: await hash(password), emailVerifiedAt: new Date(), ...extra },
    });
    await prisma.membership.create({ data: { userId: user.id, tenantId, role, status: "ACTIVE" } });
    users[key] = { id: user.id, email };
    return user.id;
  }

  /** An API client signed in as `key`, with the session flags given. */
  async function clientAs(baseURL: string | undefined, key: string, session: { mfaVerified?: boolean; authMethod?: string } = {}) {
    const token = crypto.randomBytes(32).toString("base64url");
    await prisma.session.create({
      data: {
        userId: users[key].id,
        tokenHash: crypto.createHash("sha256").update(token).digest("hex"),
        expiresAt: new Date(Date.now() + 3600_000),
        mfaVerified: session.mfaVerified ?? false,
        authMethod: session.authMethod ?? "password",
      },
    });
    const seed = await request.newContext({ baseURL });
    await seed.get("/login");
    const csrf = (await seed.storageState()).cookies.find((c) => c.name === "claimai_csrf");
    const domain = new URL(baseURL ?? "http://localhost:3000").hostname;
    const base = { domain, path: "/", expires: Date.now() / 1000 + 3600, httpOnly: true, secure: false, sameSite: "Lax" as const };
    return {
      token,
      api: await request.newContext({
        baseURL,
        storageState: {
          cookies: [{ ...base, name: "claimai_session", value: token }, ...(csrf ? [{ ...base, name: csrf.name, value: csrf.value }] : [])],
          origins: [],
        },
        extraHTTPHeaders: csrf ? { "x-csrf-token": csrf.value } : {},
      }),
    };
  }

  const totp = (secret: string, timestamp = Date.now()) =>
    new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(secret) }).generate({ timestamp });

  test.beforeAll(async ({ baseURL }) => {
    tenantId = (await prisma.tenant.create({ data: { name: `E2E MFA ${suffix}`, slug: `e2e-mfa-${suffix}` } })).id;
    // The admin already uses MFA, so turning the requirement on does not lock them out.
    await member("admin", "TENANT_ADMIN", { mfaEnabled: true });
    await member("agent", "CLAIMS_AGENT");
    await member("ssoUser", "CLAIMS_AGENT");
    admin = (await clientAs(baseURL, "admin", { mfaVerified: true })).api;
  });

  test.afterAll(async () => {
    const ids = Object.values(users).map((u) => u.id);
    await prisma.auditLog.deleteMany({ where: { OR: [{ tenantId }, { actorUserId: { in: ids } }] } });
    await prisma.session.deleteMany({ where: { userId: { in: ids } } });
    await prisma.membership.deleteMany({ where: { userId: { in: ids } } });
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
    await prisma.tenant.deleteMany({ where: { id: tenantId } });
    await prisma.$disconnect();
  });

  test("a tenant admin requires MFA for every member, and the change is audited", async () => {
    const res = await admin.patch("/api/v1/tenant/settings", { data: { requireMfa: true } });
    expect(res.status()).toBe(200);
    expect((await prisma.tenant.findUniqueOrThrow({ where: { id: tenantId } })).requireMfa).toBe(true);
    const audit = await prisma.auditLog.findFirst({ where: { tenantId, action: "TENANT_SETTINGS_CHANGED" }, orderBy: { createdAt: "desc" } });
    expect(audit?.metadata).toMatchObject({ fields: ["requireMfa"] });
  });

  test("a member without MFA is refused by the API with a clear 403", async ({ baseURL }) => {
    const { api } = await clientAs(baseURL, "agent");
    const res = await api.get("/api/v1/claims");
    expect(res.status()).toBe(403);
    const { error } = await res.json();
    expect(error.code).toBe("MFA_SETUP_REQUIRED");
    expect(error.message).toContain("Mandant verlangt");
  });

  test("…is sent to set MFA up, enrols, and gets back in only with password and code", async ({ page, baseURL }) => {
    const { token } = await clientAs(baseURL, "agent");
    const domain = new URL(baseURL ?? "http://localhost:3000").hostname;
    await page.context().addCookies([{ name: "claimai_session", value: token, domain, path: "/" }]);

    await page.goto("/app/dashboard");
    await expect(page).toHaveURL(/\/mfa\/einrichten$/);
    await expect(page.getByText("verlangt die Zwei-Faktor-Authentifizierung")).toBeVisible();

    await page.getByRole("button", { name: "MFA einrichten" }).click();
    agentSecret = (await page.getByTestId("mfa-secret").textContent())!.trim();
    await page.getByLabel("Code aus Ihrer Authenticator-App").fill(totp(agentSecret));
    await page.getByRole("button", { name: "Bestätigen & aktivieren" }).click();
    await expect(page.getByTestId("recovery-codes")).toBeVisible();

    // Enabling MFA ended every session of the account, this one included.
    expect(await prisma.session.count({ where: { userId: users.agent.id, revokedAt: null } })).toBe(0);

    await page.getByRole("link", { name: "Neu anmelden" }).click();
    await page.getByLabel("E-Mail").fill(users.agent.email);
    await page.getByLabel("Passwort").fill(password);
    await page.getByRole("button", { name: "Anmelden", exact: true }).click();
    await expect(page).toHaveURL(/\/mfa$/);
    await page.getByLabel("Code").fill(totp(agentSecret));
    await page.getByRole("button", { name: "Bestätigen" }).click();
    await expect(page).toHaveURL(/\/app\/dashboard$/);
  });

  test("a login through the company's SSO meets the requirement", async ({ baseURL }) => {
    const { api } = await clientAs(baseURL, "ssoUser", { authMethod: "sso" });
    expect((await api.get("/api/v1/claims")).status()).toBe(200);
  });

  test("MFA cannot be switched off while it is required", async ({ baseURL }) => {
    const { api } = await clientAs(baseURL, "agent", { mfaVerified: true });
    const res = await api.delete("/api/v1/auth/mfa/setup", { data: { code: totp(agentSecret) } });
    expect(res.status()).toBe(403);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: users.agent.id } })).mfaEnabled).toBe(true);
  });

  test("once the requirement is lifted, switching MFA off still takes a valid code", async ({ baseURL }) => {
    expect((await admin.patch("/api/v1/tenant/settings", { data: { requireMfa: false } })).status()).toBe(200);
    const { api } = await clientAs(baseURL, "agent", { mfaVerified: true });

    const wrong = await api.delete("/api/v1/auth/mfa/setup", { data: { code: "000000" } });
    expect(wrong.status()).toBe(400);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: users.agent.id } })).mfaEnabled).toBe(true);

    // The current code was already used to log in, and codes are single use;
    // the next period's code is within the accepted window.
    const right = await api.delete("/api/v1/auth/mfa/setup", { data: { code: totp(agentSecret, Date.now() + 30_000) } });
    expect(right.status()).toBe(200);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: users.agent.id } })).mfaEnabled).toBe(false);
  });
});
