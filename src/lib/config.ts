import { z } from "zod";

/**
 * Central, validated application configuration.
 *
 * Requirement (spec §59, §206): the app must fail fast at startup if required
 * production configuration is missing, and must never silently fall back to
 * development defaults in production.
 */

const boolFromString = z
  .string()
  .optional()
  .transform((v) => v === "true" || v === "1");

const baseSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  APP_ENV: z.enum(["development", "staging", "production"]).default("development"),
  APP_URL: z.string().url().default("http://localhost:3000"),
  APP_NAME: z.string().default("ClaimAI"),
  PRODUCTION_DATA_ALLOWED: boolFromString,

  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  REDIS_URL: z.string().min(1, "REDIS_URL is required"),

  SESSION_SECRET: z.string().min(16, "SESSION_SECRET must be set"),
  CSRF_SECRET: z.string().min(16, "CSRF_SECRET must be set"),
  SESSION_COOKIE_NAME: z.string().default("claimai_session"),
  SESSION_TTL_HOURS: z.coerce.number().int().positive().default(12),

  BOOTSTRAP_SUPER_ADMIN_EMAIL: z.string().optional(),
  BOOTSTRAP_SUPER_ADMIN_PASSWORD: z.string().optional(),

  STORAGE_PROVIDER: z.enum(["s3", "mock"]).default("mock"),
  STORAGE_ENDPOINT: z.string().optional(),
  STORAGE_REGION: z.string().default("eu-central-1"),
  STORAGE_BUCKET: z.string().default("claimai-documents"),
  STORAGE_ACCESS_KEY_ID: z.string().optional(),
  STORAGE_SECRET_ACCESS_KEY: z.string().optional(),
  STORAGE_FORCE_PATH_STYLE: boolFromString,
  STORAGE_SIGNED_URL_TTL_SECONDS: z.coerce.number().int().positive().default(120),

  MALWARE_SCAN_PROVIDER: z.enum(["mock", "clamav"]).default("mock"),
  CLAMAV_HOST: z.string().optional(),
  CLAMAV_PORT: z.coerce.number().int().optional(),

  EMAIL_PROVIDER: z.enum(["smtp", "resend", "mock"]).default("mock"),
  MAIL_FROM: z.string().default("ClaimAI <claims@example.invalid>"),
  SUPPORT_EMAIL: z.string().default("support@example.invalid"),
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().optional(),
  SMTP_USER: z.string().optional(),
  SMTP_PASSWORD: z.string().optional(),
  SMTP_SECURE: boolFromString,
  RESEND_API_KEY: z.string().optional(),
  TEST_RECIPIENT: z.string().optional(),

  AI_PROVIDER: z.enum(["mock", "openai", "anthropic"]).default("mock"),
  AI_MODEL: z.string().default("gpt-4o-mini"),
  AI_API_KEY: z.string().optional(),
  AI_MAX_INPUT_CHARS: z.coerce.number().int().positive().default(20000),
  AI_MAX_DOCUMENTS_PER_CLAIM: z.coerce.number().int().positive().default(10),
  AI_DATA_RETENTION_MODE: z.enum(["no_training", "provider_default"]).default("no_training"),
  AI_PROVIDER_REGION: z.string().default("unknown"),

  BILLING_PROVIDER: z.enum(["mock", "stripe"]).default("mock"),
  STRIPE_SECRET_KEY: z.string().optional(),
  STRIPE_WEBHOOK_SECRET: z.string().optional(),
  STRIPE_PRICE_STARTER: z.string().optional(),
  STRIPE_PRICE_PROFESSIONAL: z.string().optional(),

  RATE_LIMIT_LOGIN_MAX: z.coerce.number().int().positive().default(5),
  RATE_LIMIT_LOGIN_WINDOW_SECONDS: z.coerce.number().int().positive().default(900),
  RATE_LIMIT_CLAIM_CREATE_MAX: z.coerce.number().int().positive().default(30),
  RATE_LIMIT_CLAIM_CREATE_WINDOW_SECONDS: z.coerce.number().int().positive().default(3600),
  RATE_LIMIT_UPLOAD_MAX: z.coerce.number().int().positive().default(100),
  RATE_LIMIT_UPLOAD_WINDOW_SECONDS: z.coerce.number().int().positive().default(3600),
  CORS_ALLOWED_ORIGINS: z.string().default("http://localhost:3000"),

  SENTRY_DSN: z.string().optional(),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),

  FEATURE_AI_ANALYSIS: boolFromString,
  FEATURE_CUSTOMER_PORTAL: boolFromString,
  FEATURE_STRIPE: boolFromString,
  FEATURE_SSO: boolFromString,
  FEATURE_WEBHOOKS: boolFromString,
});

export type AppEnv = z.infer<typeof baseSchema>;

function parseEnv(): AppEnv {
  const parsed = baseSchema.safeParse(process.env);
  if (!parsed.success) {
    console.error("Invalid environment configuration:", parsed.error.flatten().fieldErrors);
    throw new Error("Invalid environment configuration. See logged field errors.");
  }
  return parsed.data;
}

const env = parseEnv();

/**
 * Production readiness / security gate (spec §128, §205-206).
 *
 * In production this throws at startup (fail fast) if secure defaults are
 * violated or required provider configuration is missing for anything that
 * has been switched on. This never silently downgrades to a dev default.
 */
function validateProductionConfig(e: AppEnv) {
  if (e.APP_ENV !== "production") return;

  const problems: string[] = [];

  if (e.SESSION_SECRET.startsWith("dev-only")) problems.push("SESSION_SECRET is still the development placeholder");
  if (e.CSRF_SECRET.startsWith("dev-only")) problems.push("CSRF_SECRET is still the development placeholder");
  if (e.DATABASE_URL.includes("localhost")) problems.push("DATABASE_URL points at localhost in production");
  if (e.STORAGE_PROVIDER === "mock") problems.push("STORAGE_PROVIDER=mock is not permitted in production");
  if (e.EMAIL_PROVIDER === "mock") problems.push("EMAIL_PROVIDER=mock is not permitted in production");
  if (e.EMAIL_PROVIDER === "smtp" && (!e.SMTP_HOST || !e.MAIL_FROM)) {
    problems.push("SMTP_HOST/MAIL_FROM required when EMAIL_PROVIDER=smtp");
  }
  if (e.BOOTSTRAP_SUPER_ADMIN_PASSWORD) {
    problems.push("BOOTSTRAP_SUPER_ADMIN_PASSWORD must be unset after initial bootstrap in production");
  }
  if (e.FEATURE_STRIPE && e.BILLING_PROVIDER === "stripe" && (!e.STRIPE_SECRET_KEY || !e.STRIPE_WEBHOOK_SECRET)) {
    problems.push("STRIPE_SECRET_KEY/STRIPE_WEBHOOK_SECRET required when Stripe billing is enabled");
  }
  if (e.AI_PROVIDER !== "mock" && !e.AI_API_KEY) {
    problems.push("AI_API_KEY required when AI_PROVIDER is not mock");
  }
  if (!e.PRODUCTION_DATA_ALLOWED) {
    problems.push(
      "PRODUCTION_DATA_ALLOWED=false — real (non-synthetic) customer data will be rejected until this is explicitly enabled after completing docs/SECURITY_CHECKLIST.md",
    );
  }

  if (problems.length > 0) {
    console.error("Production configuration problems detected:\n - " + problems.join("\n - "));
    // Only the missing-secrets/insecure-defaults problems are fatal. The
    // PRODUCTION_DATA_ALLOWED flag itself is enforced at the point where
    // real data is written (see src/security/production-gate.ts), not by
    // crashing the whole app, so ops can still run the app in a
    // "configured but not yet approved for real data" state.
    const fatal = problems.filter((p) => !p.startsWith("PRODUCTION_DATA_ALLOWED"));
    if (fatal.length > 0) {
      throw new Error("Refusing to start in production with insecure/incomplete configuration.");
    }
  }
}

validateProductionConfig(env);

export const config = env;

export const isProduction = config.APP_ENV === "production";
export const isDevelopment = config.APP_ENV === "development";
export const isTest = config.NODE_ENV === "test";

export function featureEnabled(flag: keyof Pick<AppEnv,
  "FEATURE_AI_ANALYSIS" | "FEATURE_CUSTOMER_PORTAL" | "FEATURE_STRIPE" | "FEATURE_SSO" | "FEATURE_WEBHOOKS"
>): boolean {
  return Boolean(config[flag]);
}
