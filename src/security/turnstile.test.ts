import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

/**
 * The public claim form is the only unauthenticated write path in the
 * product, so the two properties that matter here are: verification is
 * genuinely skipped (not silently passed) when no key is configured, and
 * it fails closed whenever it cannot get a positive answer from Cloudflare.
 */

const configMock = { TURNSTILE_SECRET_KEY: undefined as string | undefined, LOG_LEVEL: "error" as const };

vi.mock("@/lib/config", () => ({
  get config() {
    return configMock;
  },
  isProduction: false,
}));

vi.mock("@/lib/logger", () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const { verifyTurnstileToken } = await import("@/security/turnstile");

beforeEach(() => {
  configMock.TURNSTILE_SECRET_KEY = undefined;
  vi.restoreAllMocks();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("verifyTurnstileToken", () => {
  it("skips verification when no secret key is configured, without calling Cloudflare", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    await expect(verifyTurnstileToken("some-token")).resolves.toBe("skipped");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("fails when the form submits no token at all but verification is required", async () => {
    configMock.TURNSTILE_SECRET_KEY = "secret";
    await expect(verifyTurnstileToken(undefined)).resolves.toBe("failed");
  });

  it("passes a token Cloudflare accepts", async () => {
    configMock.TURNSTILE_SECRET_KEY = "secret";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ success: true }), { status: 200 })),
    );

    await expect(verifyTurnstileToken("good-token", "203.0.113.7")).resolves.toBe("passed");
  });

  it("fails a token Cloudflare rejects", async () => {
    configMock.TURNSTILE_SECRET_KEY = "secret";
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ success: false, "error-codes": ["invalid-input-response"] }), {
            status: 200,
          }),
      ),
    );

    await expect(verifyTurnstileToken("replayed-token")).resolves.toBe("failed");
  });

  it("fails closed when Cloudflare cannot be reached", async () => {
    configMock.TURNSTILE_SECRET_KEY = "secret";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("network unreachable");
      }),
    );

    await expect(verifyTurnstileToken("good-token")).resolves.toBe("failed");
  });

  it("fails closed on a non-OK response from the verification endpoint", async () => {
    configMock.TURNSTILE_SECRET_KEY = "secret";
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 502 })));

    await expect(verifyTurnstileToken("good-token")).resolves.toBe("failed");
  });

  it("sends the secret and the token to Cloudflare's siteverify endpoint", async () => {
    configMock.TURNSTILE_SECRET_KEY = "secret";
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({ success: true }), { status: 200 }));
    vi.stubGlobal("fetch", fetchSpy);

    await verifyTurnstileToken("good-token", "203.0.113.7");

    const [url, init] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://challenges.cloudflare.com/turnstile/v0/siteverify");
    const body = new URLSearchParams(init.body as string);
    expect(body.get("secret")).toBe("secret");
    expect(body.get("response")).toBe("good-token");
    expect(body.get("remoteip")).toBe("203.0.113.7");
  });
});
