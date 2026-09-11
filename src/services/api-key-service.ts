import crypto from "node:crypto";
import { prisma } from "@/lib/prisma";
import { hashToken } from "@/security/password";
import { recordAuditLog } from "@/services/audit-service";
import { config } from "@/lib/config";

/** Tenant API keys (spec §40, §100): shown once, stored only as a hash, prefixed by environment. */
export async function createApiKey(tenantId: string, actorUserId: string, name: string) {
  const prefix = config.APP_ENV === "production" ? "clm_live_" : "clm_test_";
  const raw = prefix + crypto.randomBytes(24).toString("base64url");

  await prisma.apiKey.create({
    data: { tenantId, name, prefix, hashedKey: hashToken(raw) },
  });

  await recordAuditLog({ tenantId, actorUserId, action: "API_KEY_CREATED", targetType: "ApiKey", metadata: { name } });

  return { rawKey: raw }; // caller must display this exactly once
}

export async function revokeApiKey(tenantId: string, actorUserId: string, apiKeyId: string) {
  await prisma.apiKey.updateMany({ where: { id: apiKeyId, tenantId }, data: { revokedAt: new Date() } });
  await recordAuditLog({ tenantId, actorUserId, action: "API_KEY_REVOKED", targetType: "ApiKey", targetId: apiKeyId });
}

export async function verifyApiKey(rawKey: string) {
  const hashed = hashToken(rawKey);
  const key = await prisma.apiKey.findUnique({ where: { hashedKey: hashed }, include: { tenant: true } });
  if (!key || key.revokedAt) return null;
  await prisma.apiKey.update({ where: { id: key.id }, data: { lastUsedAt: new Date() } });
  return key;
}

export async function listApiKeys(tenantId: string) {
  return prisma.apiKey.findMany({ where: { tenantId }, select: { id: true, name: true, prefix: true, lastUsedAt: true, revokedAt: true, createdAt: true } });
}
