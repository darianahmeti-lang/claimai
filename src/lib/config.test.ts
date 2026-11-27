import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

/**
 * The configuration module validates and throws at import time, so these
 * tests reload it against a synthetic environment rather than calling an
 * exported function. Each case starts from a fully valid production
 * environment and breaks exactly one thing, which is what makes the
 * assertion meaningful: the failure can only come from that one change.
 */

const VALID_PRODUCTION_ENV: Record<string, string> = {
  NODE_ENV: "production",
  APP_ENV: "production",
  APP_URL: "https://app.example.com",
  CORS_ALLOWED_ORIGINS: "https://app.example.com",
  DATABASE_URL: "postgresql://claimai:secret@db.internal:5432/claimai",
  REDIS_URL: "redis://redis.internal:6379",
  SESSION_SECRET: "a-real-session-secret-value-0123456789",
  CSRF_SECRET: "a-real-csrf-secret-value-0123456789",
  STORAGE_PROVIDER: "s3",
  STORAGE_BUCKET: "claimai-production-documents",
  EMAIL_PROVIDER: "smtp",
  SMTP_HOST: "email-smtp.eu-central-1.amazonaws.com",
  MAIL_FROM: "ClaimAI <noreply@example.com>",
  MALWARE_SCAN_PROVIDER: "clamav",
  CLAMAV_HOST: "clamav",
  AI_PROVIDER: "mock",
  TURNSTILE_SITE_KEY: "site-key",
  TURNSTILE_SECRET_KEY: "secret-key",
  LEGAL_COMPANY_NAME: "Beispiel AG",
  LEGAL_COMPANY_ADDRESS: "Musterstrasse 1, 0000 Testhausen",
  LEGAL_CONTACT_EMAIL: "kontakt@example.com",
  PRODUCTION_DATA_ALLOWED: "false",
};

const ORIGINAL_ENV = process.env;

function loadConfig(overrides: Record<string, string | undefined> = {}) {
  const env: Record<string, string> = { ...VALID_PRODUCTION_ENV };
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) delete env[key];
    else env[key] = value;
  }
  process.env = env as NodeJS.ProcessEnv;
  return import("@/lib/config");
}

beforeEach(() => {
  vi.resetModules();
  // The gate logs every problem it finds before throwing; keep the test
  // output readable without hiding real failures.
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  process.env = ORIGINAL_ENV;
  vi.restoreAllMocks();
});

describe("production configuration gate", () => {
  it("accepts a fully configured production environment", async () => {
    const { config } = await loadConfig();
    expect(config.APP_ENV).toBe("production");
  });

  it.each([
    ["APP_URL over plain http", { APP_URL: "http://app.example.com" }],
    ["CORS for localhost", { CORS_ALLOWED_ORIGINS: "https://app.example.com,http://localhost:3000" }],
    ["CORS over plain http", { CORS_ALLOWED_ORIGINS: "http://app.example.com" }],
    ["no trusted proxy hop", { TRUSTED_PROXY_HOPS: "0" }],
  ])("refuses to start with %s", async (_label, overrides) => {
    await expect(loadConfig(overrides)).rejects.toThrow(/insecure\/incomplete configuration/);
  });

  it("accepts a trailing comma in CORS_ALLOWED_ORIGINS, like the middleware does", async () => {
    const { config } = await loadConfig({ CORS_ALLOWED_ORIGINS: "https://app.example.com," });
    expect(config.APP_ENV).toBe("production");
  });

  it("refuses to start with the mock malware scanner", async () => {
    await expect(loadConfig({ MALWARE_SCAN_PROVIDER: "mock" })).rejects.toThrow(
      /insecure\/incomplete configuration/,
    );
  });

  it("refuses to start with ClamAV selected but no host to reach it on", async () => {
    await expect(loadConfig({ CLAMAV_HOST: undefined })).rejects.toThrow(/insecure\/incomplete configuration/);
  });

  it("refuses to start without Turnstile keys for the public claim form", async () => {
    await expect(loadConfig({ TURNSTILE_SECRET_KEY: undefined })).rejects.toThrow(
      /insecure\/incomplete configuration/,
    );
    vi.resetModules();
    await expect(loadConfig({ TURNSTILE_SITE_KEY: undefined })).rejects.toThrow(
      /insecure\/incomplete configuration/,
    );
  });

  it.each(["LEGAL_COMPANY_NAME", "LEGAL_COMPANY_ADDRESS", "LEGAL_CONTACT_EMAIL"])(
    "refuses to start without %s — the Impressum and privacy policy would name nobody",
    async (key) => {
      await expect(loadConfig({ [key]: undefined })).rejects.toThrow(/insecure\/incomplete configuration/);
    },
  );

  it("treats a blank provider name as missing rather than as a name", async () => {
    await expect(loadConfig({ LEGAL_COMPANY_NAME: "   " })).rejects.toThrow(/insecure\/incomplete configuration/);
  });

  it("rejects a provider contact address that is not an email address", async () => {
    await expect(loadConfig({ LEGAL_CONTACT_EMAIL: "kontakt at example" })).rejects.toThrow(
      /Invalid environment configuration/,
    );
  });

  it("refuses to start with the admin MFA requirement switched off", async () => {
    await expect(loadConfig({ ADMIN_MFA_REQUIRED: "false" })).rejects.toThrow(/insecure\/incomplete configuration/);
  });

  it("requires MFA for admins in production without being told to", async () => {
    const { adminMfaRequired } = await loadConfig();
    expect(adminMfaRequired()).toBe(true);
  });

  it("leaves it off elsewhere unless switched on", async () => {
    const dev = { APP_ENV: "development", NODE_ENV: "development" };
    expect((await loadConfig(dev)).adminMfaRequired()).toBe(false);
    vi.resetModules();
    expect((await loadConfig({ ...dev, ADMIN_MFA_REQUIRED: "true" })).adminMfaRequired()).toBe(true);
  });

  it("still starts with PRODUCTION_DATA_ALLOWED=false — that gate is enforced at write time", async () => {
    const { config } = await loadConfig({ PRODUCTION_DATA_ALLOWED: "false" });
    expect(config.PRODUCTION_DATA_ALLOWED).toBe(false);
  });

  it("leaves non-production environments alone", async () => {
    const { config } = await loadConfig({
      APP_ENV: "development",
      NODE_ENV: "development",
      MALWARE_SCAN_PROVIDER: "mock",
      STORAGE_PROVIDER: "mock",
      EMAIL_PROVIDER: "mock",
      TURNSTILE_SITE_KEY: undefined,
      TURNSTILE_SECRET_KEY: undefined,
      LEGAL_COMPANY_NAME: undefined,
      LEGAL_COMPANY_ADDRESS: undefined,
      LEGAL_CONTACT_EMAIL: undefined,
    });
    expect(config.MALWARE_SCAN_PROVIDER).toBe("mock");
    expect(config.LEGAL_COMPANY_NAME).toBeUndefined();
  });
});

describe("AI model resolution", () => {
  it("defaults to the selected provider's own model rather than a shared one", async () => {
    const anthropic = await loadConfig({ AI_PROVIDER: "anthropic", AI_API_KEY: "k", AI_MODEL: undefined });
    expect(anthropic.config.AI_MODEL).toMatch(/^claude-/);

    vi.resetModules();
    const openai = await loadConfig({ AI_PROVIDER: "openai", AI_API_KEY: "k", AI_MODEL: undefined });
    expect(openai.config.AI_MODEL).not.toMatch(/^claude-/);
  });

  it("refuses to start when a model id is carried over from the other vendor", async () => {
    await expect(
      loadConfig({ AI_PROVIDER: "anthropic", AI_API_KEY: "k", AI_MODEL: "gpt-4o-mini" }),
    ).rejects.toThrow(/not an Anthropic model id/);
  });

  it("treats an empty AI_MODEL as unset — .env.example ships it that way", async () => {
    const { config } = await loadConfig({ AI_PROVIDER: "anthropic", AI_API_KEY: "k", AI_MODEL: "" });
    expect(config.AI_MODEL).toMatch(/^claude-/);
  });

  it("accepts an explicitly configured model that matches its provider", async () => {
    const { config } = await loadConfig({
      AI_PROVIDER: "anthropic",
      AI_API_KEY: "k",
      AI_MODEL: "claude-opus-5",
    });
    expect(config.AI_MODEL).toBe("claude-opus-5");
  });
});

describe("validateAiModel", () => {
  // Loaded through loadConfig rather than a static import: the module runs
  // its validation on import, so a static import would evaluate it against
  // whatever happened to be in the ambient environment.
  async function fn() {
    return (await loadConfig()).validateAiModel;
  }

  it("ignores the model entirely for the mock provider", async () => {
    const validateAiModel = await fn();
    expect(() => validateAiModel({ AI_PROVIDER: "mock", AI_MODEL: "anything-at-all" })).not.toThrow();
  });

  it("rejects an Anthropic model id sent to OpenAI", async () => {
    const validateAiModel = await fn();
    expect(() => validateAiModel({ AI_PROVIDER: "openai", AI_MODEL: "claude-sonnet-5" })).toThrow(
      /is an Anthropic model id/,
    );
  });

  it("rejects a non-Anthropic model id sent to Anthropic", async () => {
    const validateAiModel = await fn();
    expect(() => validateAiModel({ AI_PROVIDER: "anthropic", AI_MODEL: "gpt-4o-mini" })).toThrow(
      /not an Anthropic model id/,
    );
  });

  it("accepts each vendor's own model ids", async () => {
    const validateAiModel = await fn();
    expect(() => validateAiModel({ AI_PROVIDER: "anthropic", AI_MODEL: "claude-sonnet-5" })).not.toThrow();
    expect(() => validateAiModel({ AI_PROVIDER: "openai", AI_MODEL: "gpt-4o-mini" })).not.toThrow();
  });
});
