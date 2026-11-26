import { describe, it, expect, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { middleware } from "@/middleware";

/**
 * The CSP is the only thing standing between an injected script and a
 * logged-in claims handler, so these tests drive the real middleware export
 * rather than a helper: what matters is the header that actually leaves on
 * every kind of response.
 *
 * NODE_ENV is read when the middleware runs (Next inlines it at build time:
 * "development" under `next dev`, "production" under `next build`), so
 * stubbing it per test is enough — no module reload needed.
 */

afterEach(() => {
  vi.unstubAllEnvs();
});

function run(path = "/app/dashboard", init?: ConstructorParameters<typeof NextRequest>[1]) {
  return middleware(new NextRequest(`http://localhost:3000${path}`, init));
}

function directive(csp: string, name: string): string | undefined {
  return csp
    .split(";")
    .map((d) => d.trim())
    .find((d) => d.startsWith(`${name} `));
}

describe("Content-Security-Policy: unsafe-eval only in development", () => {
  it("allows 'unsafe-eval' in script-src under next dev, which React's development build needs", () => {
    vi.stubEnv("NODE_ENV", "development");
    const csp = run().headers.get("Content-Security-Policy")!;

    expect(directive(csp, "script-src")).toContain("'unsafe-eval'");
  });

  it("never sends 'unsafe-eval' from a production build", () => {
    vi.stubEnv("NODE_ENV", "production");
    const csp = run().headers.get("Content-Security-Policy")!;

    expect(csp).not.toContain("unsafe-eval");
  });

  it("keeps the strict policy for any NODE_ENV other than an explicit development", () => {
    vi.stubEnv("NODE_ENV", "test");
    expect(run().headers.get("Content-Security-Policy")).not.toContain("unsafe-eval");
  });

  it("confines the development allowance to script-src", () => {
    vi.stubEnv("NODE_ENV", "development");
    const csp = run().headers.get("Content-Security-Policy")!;

    const withEval = csp
      .split(";")
      .map((d) => d.trim())
      .filter((d) => d.includes("unsafe-eval"));
    expect(withEval).toHaveLength(1);
    expect(withEval[0]).toMatch(/^script-src /);
  });
});

describe("Content-Security-Policy: what development must not loosen", () => {
  for (const env of ["development", "production"] as const) {
    it(`keeps the per-request nonce and 'strict-dynamic', and no 'unsafe-inline' for scripts (${env})`, () => {
      vi.stubEnv("NODE_ENV", env);
      const res = run();
      const scriptSrc = directive(res.headers.get("Content-Security-Policy")!, "script-src")!;

      const nonce = scriptSrc.match(/'nonce-([^']+)'/)?.[1];
      expect(nonce).toBeTruthy();
      // The same nonce is forwarded to the app so Next applies it to its own
      // inline scripts; a mismatch breaks hydration on every page.
      expect(res.headers.get("x-middleware-request-x-nonce")).toBe(nonce);
      expect(scriptSrc).toContain("'strict-dynamic'");
      expect(scriptSrc).not.toContain("'unsafe-inline'");
    });

    it(`keeps the remaining security headers (${env})`, () => {
      vi.stubEnv("NODE_ENV", env);
      const res = run();
      const csp = res.headers.get("Content-Security-Policy")!;

      expect(directive(csp, "default-src")).toBe("default-src 'self'");
      expect(directive(csp, "frame-ancestors")).toBe("frame-ancestors 'none'");
      expect(directive(csp, "object-src")).toBe("object-src 'none'");
      expect(res.headers.get("X-Frame-Options")).toBe("DENY");
      expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
      expect(res.headers.get("Referrer-Policy")).toBe("strict-origin-when-cross-origin");
      expect(res.headers.get("Cross-Origin-Opener-Policy")).toBe("same-origin");
    });
  }

  it("issues a fresh nonce per request", () => {
    vi.stubEnv("NODE_ENV", "production");
    const a = run().headers.get("x-middleware-request-x-nonce");
    const b = run().headers.get("x-middleware-request-x-nonce");
    expect(a).not.toBe(b);
  });

  it("still applies the strict policy to a CSRF rejection in production", () => {
    vi.stubEnv("NODE_ENV", "production");
    const res = run("/api/v1/claims", { method: "POST" });

    expect(res.status).toBe(403);
    expect(res.headers.get("Content-Security-Policy")).not.toContain("unsafe-eval");
  });

  it("sends HSTS only when APP_ENV is production, independent of NODE_ENV", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("APP_ENV", "staging");
    expect(run().headers.get("Strict-Transport-Security")).toBeNull();

    vi.stubEnv("APP_ENV", "production");
    expect(run().headers.get("Strict-Transport-Security")).toContain("max-age=");
  });
});

describe("CSRF exemption is limited to inbound provider callbacks", () => {
  it.each([
    ["DELETE", "/api/v1/tenant/webhooks/00000000-0000-0000-0000-000000000000"],
    ["POST", "/api/v1/tenant/webhooks/00000000-0000-0000-0000-000000000000/test"],
    ["POST", "/api/v1/tenant/webhooks/a/deliveries/b/redeliver"],
  ])("requires the CSRF token for %s %s", (method, path) => {
    const res = run(path, { method });
    expect(res.status).toBe(403);
  });

  it("lets the Stripe callback through without a CSRF token (it is signature-checked)", () => {
    const res = run("/api/webhooks/stripe", { method: "POST" });
    expect(res.status).not.toBe(403);
  });
});

describe("uploaded files keep the CSP their route sets", () => {
  it("does not put the page CSP on document downloads and previews", () => {
    const res = run("/api/v1/claims/c1/documents/d1/download");
    expect(res.headers.get("Content-Security-Policy")).toBeNull();
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(res.headers.get("X-Frame-Options")).toBe("DENY");
  });

  it("still sets the page CSP everywhere else under /api/v1/claims", () => {
    expect(run("/api/v1/claims/c1/documents").headers.get("Content-Security-Policy")).toContain("default-src 'self'");
    expect(run("/api/v1/claims/c1/documents/d1/download/x").headers.get("Content-Security-Policy")).toContain("default-src 'self'");
  });
});
