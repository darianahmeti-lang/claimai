import { test, expect, request, type APIRequestContext } from "@playwright/test";
import { PrismaClient, type Role } from "@prisma/client";
import crypto from "node:crypto";
import { clientForUser } from "./helpers";

const prisma = new PrismaClient();

/**
 * Tenant API keys through the real routes. Before this, keys could be
 * created but no endpoint accepted one. And a request carrying any
 * Authorization header skipped the CSRF check while still being
 * authenticated by the session cookie.
 */
test.describe("Tenant API keys", () => {
  test.describe.configure({ mode: "serial" });

  const suffix = crypto.randomUUID().slice(0, 8);
  let tenantId: string;
  let otherTenantId: string;
  const userIds: Record<string, string> = {};
  let admin: APIRequestContext;
  let rawKey: string;
  let ownClaimId: string;
  let foreignClaimId: string;

  async function member(key: string, role: Role, tenant: string) {
    const user = await prisma.user.create({
      data: { email: `e2e-key-${key}-${suffix}@example.invalid`, passwordHash: "unused", emailVerifiedAt: new Date() },
    });
    await prisma.membership.create({ data: { userId: user.id, tenantId: tenant, role, status: "ACTIVE" } });
    userIds[key] = user.id;
    return user.id;
  }

  async function claimIn(tenant: string, n: number, status: "MANUAL_REVIEW" | "RECEIVED" = "MANUAL_REVIEW") {
    const customer = await prisma.customer.create({
      data: { tenantId: tenant, firstName: "Test", lastName: "Kunde", email: `key-c-${n}-${suffix}@example.invalid` },
    });
    return prisma.claim.create({
      data: {
        tenantId: tenant,
        customerId: customer.id,
        claimNumber: `E2E-KEY-${suffix}-${n}`,
        claimType: "Fahrzeug",
        description: "Synthetischer Fall für den API-Key-Test.",
        incidentDate: new Date(),
        status,
      },
    });
  }

  function withKey(baseURL: string | undefined, key: string) {
    return request.newContext({ baseURL, extraHTTPHeaders: { authorization: `Bearer ${key}` } });
  }

  test.beforeAll(async ({ baseURL }) => {
    tenantId = (await prisma.tenant.create({ data: { name: `E2E Key ${suffix}`, slug: `e2e-key-${suffix}` } })).id;
    otherTenantId = (await prisma.tenant.create({ data: { name: `E2E Key B ${suffix}`, slug: `e2e-key-b-${suffix}` } })).id;
    admin = await clientForUser(baseURL, prisma, await member("admin", "TENANT_ADMIN", tenantId));
    await member("manager", "MANAGER", tenantId);
    ownClaimId = (await claimIn(tenantId, 1)).id;
    foreignClaimId = (await claimIn(otherTenantId, 2)).id;

    const res = await admin.post("/api/v1/tenant/api-keys", { data: { name: "Kernsystem" } });
    expect(res.status()).toBe(201);
    rawKey = (await res.json()).apiKey;
    expect(rawKey).toMatch(/^clm_(test|live)_/);
  });

  test.afterAll(async () => {
    const tenants = [tenantId, otherTenantId];
    const users = Object.values(userIds);
    await prisma.auditLog.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.claimStatusHistory.deleteMany({ where: { claim: { tenantId: { in: tenants } } } });
    await prisma.claim.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.customer.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.session.deleteMany({ where: { userId: { in: users } } });
    await prisma.membership.deleteMany({ where: { userId: { in: users } } });
    await prisma.user.deleteMany({ where: { id: { in: users } } });
    await prisma.tenant.deleteMany({ where: { id: { in: tenants } } });
    await prisma.$disconnect();
  });

  test("a key lists its own tenant's claims, and none of another tenant", async ({ baseURL }) => {
    const api = await withKey(baseURL, rawKey);
    const res = await api.get("/api/v1/claims?pageSize=100");
    expect(res.status()).toBe(200);
    const ids = ((await res.json()).items as { id: string }[]).map((c) => c.id);
    expect(ids).toContain(ownClaimId);
    expect(ids).not.toContain(foreignClaimId);
  });

  test("a key reads one claim, and the read is audited with the key's name", async ({ baseURL }) => {
    const api = await withKey(baseURL, rawKey);
    const res = await api.get(`/api/v1/claims/${ownClaimId}`);
    expect(res.status()).toBe(200);
    expect((await res.json()).claim.claimNumber).toBe(`E2E-KEY-${suffix}-1`);

    const viewed = await prisma.auditLog.findFirst({ where: { tenantId, action: "CLAIM_VIEWED", targetId: ownClaimId } });
    expect(viewed?.metadata).toMatchObject({ via: "api-key", apiKeyName: "Kernsystem" });
    expect(viewed?.actorUserId).toBeNull();
  });

  test("a key cannot read another tenant's claim", async ({ baseURL }) => {
    const res = await (await withKey(baseURL, rawKey)).get(`/api/v1/claims/${foreignClaimId}`);
    expect(res.status()).toBe(403);
    expect(JSON.stringify(await res.json())).not.toContain("E2E-KEY");
  });

  test("a key cannot change anything, and other endpoints say so", async ({ baseURL }) => {
    const api = await withKey(baseURL, rawKey);
    const patch = await api.patch(`/api/v1/claims/${ownClaimId}`, { data: { action: "TRANSITION_STATUS", toStatus: "APPROVED" } });
    expect(patch.status()).toBe(403);
    expect((await patch.json()).error.message).toBe("Dieser Endpunkt ist mit einem API-Key nicht zugänglich.");
    expect((await api.get("/api/v1/tenant/webhooks")).status()).toBe(403);
    expect((await prisma.claim.findUniqueOrThrow({ where: { id: ownClaimId } })).status).toBe("MANUAL_REVIEW");
  });

  test("an Authorization header no longer turns off the CSRF check for a cookie session", async ({ baseURL }) => {
    const token = crypto.randomBytes(32).toString("base64url");
    await prisma.session.create({
      data: {
        userId: userIds.manager,
        tokenHash: crypto.createHash("sha256").update(token).digest("hex"),
        expiresAt: new Date(Date.now() + 3600_000),
        mfaVerified: false,
      },
    });
    const domain = new URL(baseURL ?? "http://localhost:3000").hostname;
    // A manager's session cookie, no CSRF token, and a junk Authorization
    // header: the header skips the CSRF check, so the cookie must not count.
    const forged = await request.newContext({
      baseURL,
      storageState: {
        cookies: [{ name: "claimai_session", value: token, domain, path: "/", expires: Date.now() / 1000 + 3600, httpOnly: true, secure: false, sameSite: "Lax" }],
        origins: [],
      },
      extraHTTPHeaders: { authorization: "Bearer junk" },
    });
    const res = await forged.patch(`/api/v1/claims/${ownClaimId}`, { data: { action: "TRANSITION_STATUS", toStatus: "APPROVED" } });
    expect(res.status()).toBe(403);
    expect((await prisma.claim.findUniqueOrThrow({ where: { id: ownClaimId } })).status).toBe("MANUAL_REVIEW");
  });

  test("an unknown or revoked key is answered with 401", async ({ baseURL }) => {
    expect((await (await withKey(baseURL, "clm_test_AAAAAAAAAAAAAAAAAAAAAAAA")).get("/api/v1/claims")).status()).toBe(401);

    const keyId = (await prisma.apiKey.findFirstOrThrow({ where: { tenantId } })).id;
    expect((await admin.delete(`/api/v1/tenant/api-keys/${keyId}`)).status()).toBe(200);
    expect((await (await withKey(baseURL, rawKey)).get("/api/v1/claims")).status()).toBe(401);
  });

  test("a new key expires within the chosen lifetime; other lifetimes are refused", async () => {
    const res = await admin.post("/api/v1/tenant/api-keys", { data: { name: "Monatlich", expiresInDays: 30 } });
    expect(res.status()).toBe(201);
    const { expiresAt } = await res.json();
    const days = (new Date(expiresAt).getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(29.9);
    expect(days).toBeLessThan(30.1);

    for (const expiresInDays of [0, 7, 3650]) {
      const bad = await admin.post("/api/v1/tenant/api-keys", { data: { name: "Ungültig", expiresInDays } });
      expect(bad.status()).toBe(400);
    }
    const list = await (await admin.get("/api/v1/tenant/api-keys")).json();
    expect(list.keys.every((k: { expiresAt: string | null }) => k.expiresAt !== null)).toBe(true);
  });

  test("an expired key is answered with 401", async ({ baseURL }) => {
    const res = await admin.post("/api/v1/tenant/api-keys", { data: { name: "Läuft ab", expiresInDays: 30 } });
    const key = (await res.json()).apiKey as string;
    expect((await (await withKey(baseURL, key)).get("/api/v1/claims")).status()).toBe(200);
    const row = await prisma.apiKey.findFirstOrThrow({ where: { tenantId, name: "Läuft ab" } });
    await prisma.apiKey.update({ where: { id: row.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await (await withKey(baseURL, key)).get("/api/v1/claims")).status()).toBe(401);
  });

  test("an admin cannot revoke another tenant's key", async () => {
    const foreign = await prisma.apiKey.create({
      data: { tenantId: otherTenantId, name: "Fremd", prefix: "clm_test_", hashedKey: `e2e-foreign-${suffix}`, expiresAt: new Date(Date.now() + 86_400_000) },
    });
    expect((await admin.delete(`/api/v1/tenant/api-keys/${foreign.id}`)).status()).toBe(404);
    expect((await prisma.apiKey.findUniqueOrThrow({ where: { id: foreign.id } })).revokedAt).toBeNull();
    await prisma.apiKey.delete({ where: { id: foreign.id } });
  });

  test("only tenant admins can list, create or revoke keys", async ({ baseURL }) => {
    const manager = await clientForUser(baseURL, prisma, userIds.manager);
    expect((await manager.get("/api/v1/tenant/api-keys")).status()).toBe(403);
    expect((await manager.post("/api/v1/tenant/api-keys", { data: { name: "Nicht erlaubt" } })).status()).toBe(403);
    const keyId = (await prisma.apiKey.findFirstOrThrow({ where: { tenantId, revokedAt: null } })).id;
    expect((await manager.delete(`/api/v1/tenant/api-keys/${keyId}`)).status()).toBe(403);
    expect((await prisma.apiKey.findUniqueOrThrow({ where: { id: keyId } })).revokedAt).toBeNull();
  });
});
