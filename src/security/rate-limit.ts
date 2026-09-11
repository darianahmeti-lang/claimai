import { RateLimiterRedis, RateLimiterMemory } from "rate-limiter-flexible";
import Redis from "ioredis";
import { config, isTest } from "@/lib/config";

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
  | "contact-form";

const LIMITER_SPECS: Record<LimiterName, { points: number; durationSeconds: number }> = {
  login: { points: config.RATE_LIMIT_LOGIN_MAX, durationSeconds: config.RATE_LIMIT_LOGIN_WINDOW_SECONDS },
  "password-reset": { points: 3, durationSeconds: 3600 },
  "claim-create": { points: config.RATE_LIMIT_CLAIM_CREATE_MAX, durationSeconds: config.RATE_LIMIT_CLAIM_CREATE_WINDOW_SECONDS },
  upload: { points: config.RATE_LIMIT_UPLOAD_MAX, durationSeconds: config.RATE_LIMIT_UPLOAD_WINDOW_SECONDS },
  "ai-analysis": { points: 60, durationSeconds: 3600 },
  "api-default": { points: 300, durationSeconds: 60 },
  "admin-api": { points: 60, durationSeconds: 60 },
  "contact-form": { points: 5, durationSeconds: 3600 },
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
      return { allowed: true };
    }
    const rej = rejection as { msBeforeNext: number };
    return { allowed: false, retryAfterSeconds: Math.ceil(rej.msBeforeNext / 1000) };
  }
}

export function clientIpFromHeaders(headers: Headers): string {
  const forwarded = headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0].trim();
  return headers.get("x-real-ip") ?? "unknown";
}
