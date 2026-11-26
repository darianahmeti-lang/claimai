import type { Tenant } from "@prisma/client";
import { UnauthorizedError } from "@/server/tenant-context";
import { ApiError } from "@/lib/api-error";
import { verifyApiKey } from "@/services/api-key-service";
import { checkRateLimit } from "@/security/rate-limit";

/**
 * Programmatic, read-only access with a tenant API key
 * (`Authorization: Bearer clm_…`). A key opens only the endpoints that call
 * this — today listing and reading claims — and is bound to its tenant:
 * the tenant comes from the key's record, never from the request.
 *
 * Everywhere else a request with an Authorization header is not
 * authenticated at all, not even by a session cookie it may also carry
 * (src/security/session.ts), because such requests skip the CSRF check.
 */
export interface ApiKeyContext {
  tenant: Tenant;
  apiKey: { id: string; name: string };
}

/**
 * Null when the request carries no Authorization header, so the caller can
 * fall back to the session. Throws 401 for a header that is not a valid,
 * unrevoked key of an active tenant, and 429 above the per-key rate limit.
 */
export async function apiKeyContext(req: Request): Promise<ApiKeyContext | null> {
  const header = req.headers.get("authorization");
  if (!header) return null;

  const match = /^Bearer\s+(clm_(?:live|test)_[A-Za-z0-9_-]{16,128})$/.exec(header.trim());
  const key = match ? await verifyApiKey(match[1]) : null;
  if (!key) throw new UnauthorizedError("Invalid, revoked or malformed API key.");

  const rl = await checkRateLimit("api-default", `apikey:${key.id}`);
  if (!rl.allowed) {
    throw new ApiError(429, "RATE_LIMITED", `Zu viele Anfragen. Bitte in ${rl.retryAfterSeconds}s erneut versuchen.`);
  }

  return { tenant: key.tenant, apiKey: { id: key.id, name: key.name } };
}
