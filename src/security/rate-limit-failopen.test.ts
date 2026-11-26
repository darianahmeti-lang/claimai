import { describe, it, expect, vi } from "vitest";

/**
 * S10 (docs/SECURITY_AUDIT.md): when the limiter backend fails, requests are
 * let through (the app must not go down with Redis) but the failure is logged
 * so it can be alerted on.
 */
const logged = vi.fn();
vi.mock("@/lib/logger", () => ({ logger: { error: logged, warn: vi.fn(), info: vi.fn(), debug: vi.fn() } }));
vi.mock("rate-limiter-flexible", () => {
  class Failing {
    consume() {
      return Promise.reject(new Error("connection refused"));
    }
  }
  return { RateLimiterMemory: Failing, RateLimiterRedis: Failing };
});

const { checkRateLimit } = await import("@/security/rate-limit");

describe("rate limiter backend failure", () => {
  it("fails open and logs the failure", async () => {
    expect(await checkRateLimit("login", "1.2.3.4:someone@example.invalid")).toEqual({ allowed: true });
    expect(logged).toHaveBeenCalledWith("rate-limit.backend_unavailable", expect.objectContaining({ limiter: "login" }));
  });
});
