import { describe, it, expect, beforeAll, afterAll } from "vitest";
import crypto from "node:crypto";
import { prisma } from "@/lib/prisma";
import { closeAllQueues } from "@/jobs/queue";
import { apiKeyContext } from "@/server/api-key-auth";
import { createApiKey, revokeApiKey } from "@/services/api-key-service";
import { UnauthorizedError } from "@/server/tenant-context";

/**
 * Tenant API keys existed — they could be created and revoked — but no
 * endpoint accepted one. These tests pin down how a key is now checked.
 */
describe("API key authentication (integration)", () => {
  const suffix = crypto.randomUUID().slice(0, 8);
  let tenantId: string;
  let adminId: string;
  let rawKey: string;

  const req = (authorization?: string) =>
    new Request("http://localhost/api/v1/claims", { headers: authorization ? { authorization } : {} });

  beforeAll(async () => {
    tenantId = (await prisma.tenant.create({ data: { name: `Key ${suffix}`, slug: `key-int-${suffix}` } })).id;
    adminId = (await prisma.user.create({ data: { email: `key-admin-${suffix}@example.invalid`, passwordHash: "unused" } })).id;
    rawKey = (await createApiKey(tenantId, adminId, "ERP")).rawKey;
  });

  afterAll(async () => {
    await prisma.auditLog.deleteMany({ where: { tenantId } });
    await prisma.tenant.deleteMany({ where: { id: tenantId } });
    await prisma.user.deleteMany({ where: { id: adminId } });
    await closeAllQueues();
  });

  it("leaves a request without Authorization header to the session", async () => {
    expect(await apiKeyContext(req())).toBeNull();
  });

  it("resolves a valid key to its own tenant", async () => {
    const ctx = await apiKeyContext(req(`Bearer ${rawKey}`));
    expect(ctx?.tenant.id).toBe(tenantId);
    expect(ctx?.apiKey.name).toBe("ERP");
  });

  it.each([
    ["an unknown key", "Bearer clm_test_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"],
    ["a malformed key", "Bearer not-a-claimai-key"],
    ["another scheme", "Basic dXNlcjpwYXNz"],
  ])("refuses %s with 401 instead of falling back to the session", async (_label, header) => {
    await expect(apiKeyContext(req(header))).rejects.toBeInstanceOf(UnauthorizedError);
  });

  it("refuses a key while its tenant is suspended", async () => {
    await prisma.tenant.update({ where: { id: tenantId }, data: { status: "SUSPENDED" } });
    try {
      await expect(apiKeyContext(req(`Bearer ${rawKey}`))).rejects.toBeInstanceOf(UnauthorizedError);
    } finally {
      await prisma.tenant.update({ where: { id: tenantId }, data: { status: "ACTIVE" } });
    }
  });

  it("records use at most once a minute, not on every request", async () => {
    const key = await prisma.apiKey.findFirstOrThrow({ where: { tenantId } });
    const recent = new Date(Date.now() - 10_000);
    await prisma.apiKey.update({ where: { id: key.id }, data: { lastUsedAt: recent } });
    await apiKeyContext(req(`Bearer ${rawKey}`));
    expect((await prisma.apiKey.findUniqueOrThrow({ where: { id: key.id } })).lastUsedAt).toEqual(recent);
  });

  it("refuses a revoked key, and audits the revocation once", async () => {
    const key = await prisma.apiKey.findFirstOrThrow({ where: { tenantId } });
    expect(await revokeApiKey(tenantId, adminId, key.id)).toBe(true);
    expect(await revokeApiKey(tenantId, adminId, key.id)).toBe(false);
    await expect(apiKeyContext(req(`Bearer ${rawKey}`))).rejects.toBeInstanceOf(UnauthorizedError);
    expect(await prisma.auditLog.count({ where: { tenantId, action: "API_KEY_REVOKED" } })).toBe(1);
  });
});
