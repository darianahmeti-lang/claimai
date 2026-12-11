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

/**
 * A blank line in a .env file (`LEGAL_PHONE=`) arrives as an empty string,
 * not as an absent variable. Treat it as unset, so an example file copied as
 * is reads as "not configured" rather than as a configured empty value.
 */
const blankAsUnset = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);
const optionalText = z.preprocess(blankAsUnset, z.string().trim().optional());

const baseSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  APP_ENV: z.enum(["development", "staging", "production"]).default("development"),
  APP_URL: z.string().url().default("http://localhost:3000"),
  APP_NAME: z.string().default("ClaimAI"),
  PRODUCTION_DATA_ALLOWED: boolFromString,

  // The legal entity operating this installation, shown in the Impressum and
  // named in the privacy policy and terms. Required in production (see
  // validateProductionConfig); never filled with a default, so a page can
  // never present an invented company as the provider.
  LEGAL_COMPANY_NAME: optionalText,
  LEGAL_COMPANY_ADDRESS: optionalText,
  LEGAL_CONTACT_EMAIL: z.preprocess(blankAsUnset, z.string().trim().email().optional()),
  LEGAL_PHONE: optionalText,
  LEGAL_REPRESENTATIVES: optionalText,
  LEGAL_REGISTER_ENTRY: optionalText,
  LEGAL_VAT_ID: optionalText,

  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  REDIS_URL: z.string().min(1, "REDIS_URL is required"),
  /** Key prefix of the job queues; separates environments (or a test) sharing one Redis. */
  QUEUE_PREFIX: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/).default("bull"),

  SESSION_SECRET: z.string().min(16, "SESSION_SECRET must be set"),
  CSRF_SECRET: z.string().min(16, "CSRF_SECRET must be set"),
  SESSION_COOKIE_NAME: z.string().default("claimai_session"),
  SESSION_TTL_HOURS: z.coerce.number().int().positive().default(12),
  // Super admins and tenant admins must use a second factor. Unset means:
  // on in production, off elsewhere (so local demos keep working). An
  // explicit "false" is refused in production — see validateProductionConfig.
  ADMIN_MFA_REQUIRED: z.preprocess(blankAsUnset, z.enum(["true", "false"]).optional()),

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
  // Left without a default on purpose: no single default is correct for
  // every provider. When unset, the selected provider's own default from
  // DEFAULT_AI_MODEL is used, and a model id from the wrong vendor is
  // rejected at startup (validateAiModel below).
  //
  // `AI_MODEL=` in a .env file reaches us as an empty string, not as an
  // absent variable — which is exactly how .env.example ships it. Treat
  // that as "not set" rather than as an invalid one-character-minimum
  // value, or copying .env.example stops the app from booting at all.
  AI_MODEL: z.preprocess((v) => (v === "" ? undefined : v), z.string().min(1).optional()),
  AI_API_KEY: z.string().optional(),
  AI_MAX_INPUT_CHARS: z.coerce.number().int().positive().default(20000),
  AI_MAX_DOCUMENTS_PER_CLAIM: z.coerce.number().int().positive().default(10),
  // Limits for one analysis request (src/ai/analysis/inputs.ts, src/ai/provider.ts).
  // Total text across all documents; each document is also capped by AI_MAX_INPUT_CHARS.
  AI_MAX_TOTAL_INPUT_CHARS: z.coerce.number().int().positive().default(60000),
  // Photos and rendered pages of scanned PDFs sent to the model, per claim.
  AI_MAX_IMAGES: z.coerce.number().int().min(0).max(20).default(8),
  // Pages rendered from a PDF that has (almost) no text layer.
  AI_PDF_RENDER_PAGES: z.coerce.number().int().min(0).max(10).default(3),
  // Includes the model's thinking tokens on current Anthropic models.
  AI_MAX_OUTPUT_TOKENS: z.coerce.number().int().min(1000).max(32000).default(16000),
  // Anthropic only: effort level (output_config.effort). Unset = the model's
  // default (Claude Opus 5.5: medium, Claude Sonnet 5.5: high).
  AI_EFFORT: z.preprocess((v) => (v === "" ? undefined : v), z.enum(["low", "medium", "high", "xhigh", "max"]).optional()),
  // Per attempt. A claim with several documents and images takes a while,
  // longer with the model thinking first.
  AI_TIMEOUT_MS: z.coerce.number().int().min(5000).max(600000).default(180000),
  // Retries after the first attempt, for rate limits, provider errors and timeouts only.
  AI_MAX_RETRIES: z.coerce.number().int().min(0).max(5).default(2),
  // Invoices and quotes are read by a separate extraction step (Anthropic only):
  // the low-cost model first, the fallback model when ClaimAI's checks do not
  // confirm its answer, and the fallback model directly for scans and photos.
  // "off": the analysis model's own positions are used.
  AI_INVOICE_EXTRACTION: z.preprocess((v) => (v === "" ? undefined : v), z.enum(["tiered", "off"]).default("tiered")),
  AI_EXTRACTION_MODEL: z.preprocess((v) => (v === "" ? undefined : v), z.string().startsWith("claude-").default("claude-haiku-5-5")),
  AI_EXTRACTION_FALLBACK_MODEL: z.preprocess((v) => (v === "" ? undefined : v), z.string().startsWith("claude-").default("claude-sonnet-5-5")),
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
  // Proxies in front of the app that append to X-Forwarded-For (1 = load
  // balancer, 2 = CDN + load balancer, 0 = none: ignore the header).
  TRUSTED_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(1),
  // Sessions end after this many minutes without a request (in addition to SESSION_TTL_HOURS).
  SESSION_IDLE_MINUTES: z.coerce.number().int().min(5).max(24 * 60).default(60),

  // Cloudflare Turnstile protects the public, unauthenticated claim form.
  // The site key is public (it is rendered into the page); the secret key
  // is only ever used server-side for the siteverify call.
  TURNSTILE_SITE_KEY: z.string().optional(),
  TURNSTILE_SECRET_KEY: z.string().optional(),

  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),

  FEATURE_AI_ANALYSIS: boolFromString,
  FEATURE_CUSTOMER_PORTAL: boolFromString,
  FEATURE_STRIPE: boolFromString,
  FEATURE_SSO: boolFromString,
  FEATURE_WEBHOOKS: boolFromString,
});

/**
 * The model actually sent to each provider when AI_MODEL is unset. These are
 * per-provider because a single shared default is wrong for every provider
 * but one — and a wrong model id fails at the provider with an opaque API
 * error long after startup, rather than here.
 */
const DEFAULT_AI_MODEL = {
  mock: "mock-heuristic-v2",
  openai: "gpt-4o-mini",
  anthropic: "claude-sonnet-5-5",
} as const satisfies Record<z.infer<typeof baseSchema>["AI_PROVIDER"], string>;

const envSchema = baseSchema.transform((e) => ({
  ...e,
  AI_MODEL: e.AI_MODEL ?? DEFAULT_AI_MODEL[e.AI_PROVIDER],
}));

export type AppEnv = z.infer<typeof envSchema>;

function parseEnv(): AppEnv {
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    console.error("Invalid environment configuration:", parsed.error.flatten().fieldErrors);
    throw new Error("Invalid environment configuration. See logged field errors.");
  }
  return parsed.data;
}

/**
 * A model id from the wrong vendor is a configuration bug in any
 * environment, not an environment-specific policy, so this is enforced
 * everywhere rather than only under APP_ENV=production. Every Anthropic
 * model id starts with `claude-` and no OpenAI one does, which catches a
 * cross-vendor mix-up without maintaining a list of individual model names.
 */
export function validateAiModel(e: Pick<AppEnv, "AI_PROVIDER" | "AI_MODEL">) {
  if (e.AI_PROVIDER === "mock") return;

  const looksAnthropic = e.AI_MODEL.startsWith("claude-");
  if (e.AI_PROVIDER === "anthropic" && !looksAnthropic) {
    throw new Error(
      `AI_PROVIDER=anthropic but AI_MODEL="${e.AI_MODEL}" is not an Anthropic model id (expected one starting with "claude-").`,
    );
  }
  if (e.AI_PROVIDER === "openai" && looksAnthropic) {
    throw new Error(`AI_PROVIDER=openai but AI_MODEL="${e.AI_MODEL}" is an Anthropic model id.`);
  }
}

const env = parseEnv();
validateAiModel(env);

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
  // Links in e-mails (claimant answer links carry an access token) and cookies need https.
  if (!e.APP_URL.startsWith("https://")) problems.push("APP_URL must use https in production");
  const corsOrigins = e.CORS_ALLOWED_ORIGINS.split(",").map((o) => o.trim()).filter(Boolean); // as in the middleware
  if (corsOrigins.some((o) => !o.startsWith("https://") || o.includes("localhost"))) {
    problems.push("CORS_ALLOWED_ORIGINS must list https origins only (no localhost) in production");
  }
  // 0 would fall back to the client-supplied X-Real-IP header: every IP-based limit could be bypassed.
  if (e.TRUSTED_PROXY_HOPS < 1) problems.push("TRUSTED_PROXY_HOPS must be at least 1 in production (the app runs behind a proxy)");
  if (e.STORAGE_PROVIDER === "mock") problems.push("STORAGE_PROVIDER=mock is not permitted in production");
  if (e.EMAIL_PROVIDER === "mock") problems.push("EMAIL_PROVIDER=mock is not permitted in production");
  if (e.EMAIL_PROVIDER === "smtp" && (!e.SMTP_HOST || !e.MAIL_FROM)) {
    problems.push("SMTP_HOST/MAIL_FROM required when EMAIL_PROVIDER=smtp");
  }
  if (e.ADMIN_MFA_REQUIRED === "false") {
    problems.push("ADMIN_MFA_REQUIRED=false is not permitted in production — admin accounts must use a second factor");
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
  // The mock scanner recognises only the EICAR test string. In production it
  // would wave every real upload through as CLEAN while the UI and the audit
  // log both report that the document was scanned.
  if (e.MALWARE_SCAN_PROVIDER === "mock") {
    problems.push("MALWARE_SCAN_PROVIDER=mock is not permitted in production — it detects only the EICAR test file");
  }
  if (e.MALWARE_SCAN_PROVIDER === "clamav" && !e.CLAMAV_HOST) {
    problems.push("CLAMAV_HOST required when MALWARE_SCAN_PROVIDER=clamav");
  }
  // The public claim form is unauthenticated and internet-facing; a honeypot
  // field and a per-IP rate limit are not a bot defence on their own.
  if (!e.TURNSTILE_SITE_KEY || !e.TURNSTILE_SECRET_KEY) {
    problems.push("TURNSTILE_SITE_KEY/TURNSTILE_SECRET_KEY required in production to protect the public claim form");
  }
  // A public site without the operator's identity has no valid Impressum,
  // and its privacy policy and terms would name nobody as the responsible
  // party.
  if (!e.LEGAL_COMPANY_NAME || !e.LEGAL_COMPANY_ADDRESS || !e.LEGAL_CONTACT_EMAIL) {
    problems.push(
      "LEGAL_COMPANY_NAME/LEGAL_COMPANY_ADDRESS/LEGAL_CONTACT_EMAIL required in production for the Impressum, privacy policy and terms",
    );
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

/** Whether super admins and tenant admins must use a second factor. */
export function adminMfaRequired(): boolean {
  return config.ADMIN_MFA_REQUIRED === undefined ? isProduction : config.ADMIN_MFA_REQUIRED === "true";
}
export const isDevelopment = config.APP_ENV === "development";
export const isTest = config.NODE_ENV === "test";

export function featureEnabled(flag: keyof Pick<AppEnv,
  "FEATURE_AI_ANALYSIS" | "FEATURE_CUSTOMER_PORTAL" | "FEATURE_STRIPE" | "FEATURE_SSO" | "FEATURE_WEBHOOKS"
>): boolean {
  return Boolean(config[flag]);
}
