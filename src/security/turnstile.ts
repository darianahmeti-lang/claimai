import { config } from "@/lib/config";
import { logger } from "@/lib/logger";

/**
 * Cloudflare Turnstile verification for the public, unauthenticated claim
 * form (spec §83, §174). The form is the only endpoint on the internet that
 * writes to the database without a session, so the honeypot field and the
 * per-IP rate limit it already had are a floor, not a bot defence.
 *
 * Verification runs only when TURNSTILE_SECRET_KEY is configured, so local
 * development, CI and the E2E suite keep working with zero external
 * credentials. In production both halves of the key pair are mandatory —
 * the app refuses to start without them (src/lib/config.ts).
 */

const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const TIMEOUT_MS = 5000;

export type TurnstileOutcome = "skipped" | "passed" | "failed";

interface SiteverifyResponse {
  success: boolean;
  "error-codes"?: string[];
}

export async function verifyTurnstileToken(token: string | undefined, remoteIp?: string): Promise<TurnstileOutcome> {
  const secret = config.TURNSTILE_SECRET_KEY;
  if (!secret) return "skipped";

  if (!token) {
    logger.warn("Turnstile token missing on public claim submission");
    return "failed";
  }

  const body = new URLSearchParams({ secret, response: token });
  if (remoteIp) body.set("remoteip", remoteIp);

  try {
    const res = await fetch(SITEVERIFY_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });

    if (!res.ok) {
      logger.error("Turnstile siteverify returned a non-OK status", { status: res.status });
      return "failed";
    }

    const json = (await res.json()) as SiteverifyResponse;
    if (json.success) return "passed";

    // Cloudflare's error codes describe the token, not the user, and carry
    // no personal data — safe to log for diagnosis.
    logger.warn("Turnstile verification rejected a token", { errorCodes: json["error-codes"] ?? [] });
    return "failed";
  } catch (err) {
    // Fail closed. An unreachable verifier means a required control is not
    // running; the alternative is quietly turning bot protection off for
    // the duration of the outage. This logs at error level, which is what
    // the CloudWatch metric filter alarms on.
    logger.error("Turnstile verification could not be completed", {
      reason: err instanceof Error ? err.message : "unknown",
    });
    return "failed";
  }
}
