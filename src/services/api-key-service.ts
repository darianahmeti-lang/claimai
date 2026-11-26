import crypto from "node:crypto";
import { prisma } from "@/lib/prisma";
import { hashToken } from "@/security/password";
import { recordAuditLog } from "@/services/audit-service";
import { config } from "@/lib/config";

/**
 * Tenant API keys (spec §40, §100): shown once, stored only as a hash,
 * prefixed by environment, read-only (claims list and detail), and — since
 * Phase 3 — always with an expiry of at most one year.
 */
export const API_KEY_LIFETIMES_DAYS = [30, 90, 180, 365] as const;

export class ApiKeyLifetimeError extends Error {
  readonly code = "INVALID_LIFETIME";
}

export async function createApiKey(tenantId: string, actorUserId: string, name: string, expiresInDays: number = 365) {
  if (!(API_KEY_LIFETIMES_DAYS as readonly number[]).includes(expiresInDays)) {
    throw new ApiKeyLifetimeError(`Laufzeit muss eine von ${API_KEY_LIFETIMES_DAYS.join(", ")} Tagen sein.`);
  }
  const prefix = config.APP_ENV === "production" ? "clm_live_" : "clm_test_";
  const raw = prefix + crypto.randomBytes(24).toString("base64url");
  // Every new key expires; a forgotten integration key does not stay valid forever.
  const expiresAt = new Date(Date.now() + expiresInDays * 86_400_000);

  const key = await prisma.apiKey.create({
    data: { tenantId, name, prefix, hashedKey: hashToken(raw), expiresAt },
  });

  await recordAuditLog({
    tenantId,
    actorUserId,
    action: "API_KEY_CREATED",
    targetType: "ApiKey",
    targetId: key.id,
    metadata: { name, expiresAt: expiresAt.toISOString(), scope: "claims:read" },
  });

  return { rawKey: raw, id: key.id, expiresAt }; // caller must display rawKey exactly once
}

export async function revokeApiKey(tenantId: string, actorUserId: string, apiKeyId: string) {
  const revoked = await prisma.apiKey.updateMany({ where: { id: apiKeyId, tenantId, revokedAt: null }, data: { revokedAt: new Date() } });
  // No audit entry for a key that is not this tenant's or already revoked.
  if (revoked.count > 0) {
    await recordAuditLog({ tenantId, actorUserId, action: "API_KEY_REVOKED", targetType: "ApiKey", targetId: apiKeyId });
  }
  return revoked.count > 0;
}

/** The key's record if it is valid, not revoked, not expired, and its tenant is active; otherwise null. */
export async function verifyApiKey(rawKey: string) {
  const hashed = hashToken(rawKey);
  const key = await prisma.apiKey.findUnique({ where: { hashedKey: hashed }, include: { tenant: true } });
  if (!key || key.revokedAt || key.tenant.status !== "ACTIVE") return null;
  // Keys from before expiry existed have none; every newer key does.
  if (key.expiresAt && key.expiresAt.getTime() <= Date.now()) return null;
  // At most one write a minute per key, not one per request.
  if (!key.lastUsedAt || Date.now() - key.lastUsedAt.getTime() > 60_000) {
    await prisma.apiKey.update({ where: { id: key.id }, data: { lastUsedAt: new Date() } });
  }
  return key;
}

export async function listApiKeys(tenantId: string) {
  return prisma.apiKey.findMany({ where: { tenantId }, select: { id: true, name: true, prefix: true, lastUsedAt: true, revokedAt: true, expiresAt: true, createdAt: true },
    orderBy: { createdAt: "desc" },
  });
}
