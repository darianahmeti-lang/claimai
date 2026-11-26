import { RateLimiterRedis, RateLimiterMemory } from "rate-limiter-flexible";
import Redis from "ioredis";
import { config, isTest } from "@/lib/config";
import { logger } from "@/lib/logger";

/**
 * Distributed rate limiting (spec §24, §25). Backed by Redis in every real
 * environment so limits are enforced across all app instances; falls back
 * to an in-memory limiter only for unit tests where Redis is not started.
 */

let redisClient: Redis | null = null;
function getRedis(): Redis {
  if (!redisClient) {
    redisClient = new Redis(config.REDIS_URL, { maxRetriesPerRequest: 1, lazyConnect: false });
    redisClient.on("error", () => {
      /* handled by limiter failures individually; avoid unhandled rejection noise */
    });
  }
  return redisClient;
}

export type LimiterName =
  | "login"
  | "password-reset"
  | "claim-create"
  | "upload"
  | "ai-analysis"
  | "api-default"
  | "admin-api"
  | "contact-form"
  | "mfa-user"
  | "claimant-reply";

const LIMITER_SPECS: Record<LimiterName, { points: number; durationSeconds: number }> = {
  login: { points: config.RATE_LIMIT_LOGIN_MAX, durationSeconds: config.RATE_LIMIT_LOGIN_WINDOW_SECONDS },
  "password-reset": { points: 3, durationSeconds: 3600 },
  "claim-create": { points: config.RATE_LIMIT_CLAIM_CREATE_MAX, durationSeconds: config.RATE_LIMIT_CLAIM_CREATE_WINDOW_SECONDS },
  upload: { points: config.RATE_LIMIT_UPLOAD_MAX, durationSeconds: config.RATE_LIMIT_UPLOAD_WINDOW_SECONDS },
  "ai-analysis": { points: 60, durationSeconds: 3600 },
  "api-default": { points: 300, durationSeconds: 60 },
  "admin-api": { points: 60, durationSeconds: 60 },
  "contact-form": { points: 5, durationSeconds: 3600 },
  // Per account, whatever the IP: bounds guessing a second-factor code even
  // for an attacker who already has the password and rotates addresses.
  "mfa-user": { points: 10, durationSeconds: 900 },
  // Answers via a claimant link (per link and IP).
  "claimant-reply": { points: 20, durationSeconds: 3600 },
};

const limiters = new Map<LimiterName, RateLimiterRedis | RateLimiterMemory>();

function getLimiter(name: LimiterName) {
  let limiter = limiters.get(name);
  if (!limiter) {
    const spec = LIMITER_SPECS[name];
    limiter = isTest
      ? new RateLimiterMemory({ points: spec.points, duration: spec.durationSeconds, keyPrefix: `rl:${name}` })
      : new RateLimiterRedis({
          storeClient: getRedis(),
          points: spec.points,
          duration: spec.durationSeconds,
          keyPrefix: `rl:${name}`,
        });
    limiters.set(name, limiter);
  }
  return limiter;
}

export interface RateLimitResult {
  allowed: boolean;
  remainingPoints?: number;
  retryAfterSeconds?: number;
}

/** Consumes one point for `key` (typically `ip`, `userId`, or `tenantId:ip`). */
export async function checkRateLimit(name: LimiterName, key: string): Promise<RateLimitResult> {
  const limiter = getLimiter(name);
  try {
    const res = await limiter.consume(key);
    return { allowed: true, remainingPoints: res.remainingPoints };
  } catch (rejection) {
    if (rejection instanceof Error) {
      // Redis unreachable: fail open but log — never take down the whole app
      // because the rate limiter backend is down, but this is alertable.
      logger.error("rate-limit.backend_unavailable", { limiter: name, error: rejection.name });
      return { allowed: true };
    }
    const rej = rejection as { msBeforeNext: number };
    return { allowed: false, retryAfterSeconds: Math.ceil(rej.msBeforeNext / 1000) };
  }
}

/**
 * The client's IP as seen by the closest trusted proxy.
 *
 * `X-Forwarded-For` is a list each proxy appends to; everything left of the
 * entries added by our own proxies is whatever the client chose to send.
 * Taking the first entry, as before, let anyone pick a new "IP" per request
 * and slip past every IP-based limit. With TRUSTED_PROXY_HOPS proxies in
 * front of the app (1 = load balancer only, 2 = CDN + load balancer), the
 * client is the entry that many places from the right.
 */
export function clientIpFromHeaders(headers: Headers, trustedHops = config.TRUSTED_PROXY_HOPS): string {
  const forwarded = headers.get("x-forwarded-for");
  if (forwarded && trustedHops > 0) {
    const hops = forwarded.split(",").map((h) => h.trim()).filter(Boolean);
    const ip = hops[Math.max(0, hops.length - trustedHops)];
    if (ip) return ip;
  }
  return headers.get("x-real-ip") ?? "unknown";
}

const usedOnce = new Map<string, number>();

/**
 * True the first time `key` is seen within `ttlSeconds`, false after.
 * Used to make one-time codes (TOTP) single-use. Redis in real environments
 * so it holds across instances; memory in unit tests. If Redis is down the
 * code is accepted (fail open, logged) — the per-account rate limit still applies.
 */
export async function consumeOnce(key: string, ttlSeconds: number): Promise<boolean> {
  if (isTest) {
    const now = Date.now();
    const until = usedOnce.get(key);
    if (until && until > now) return false;
    usedOnce.set(key, now + ttlSeconds * 1000);
    return true;
  }
  try {
    return (await getRedis().set(`once:${key}`, "1", "EX", ttlSeconds, "NX")) === "OK";
  } catch (err) {
    logger.error("rate-limit.backend_unavailable", { limiter: "consume-once", error: err instanceof Error ? err.name : "unknown" });
    return true;
  }
}
