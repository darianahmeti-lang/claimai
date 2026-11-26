import crypto from "node:crypto";
import { config } from "@/lib/config";

/**
 * Authenticated encryption (AES-256-GCM) for secrets the application has to
 * store or hand to the browser and read back: an identity provider's client
 * secret, the state of an SSO login in progress.
 *
 * Each purpose gets its own key, derived from SESSION_SECRET, so a value
 * sealed for one purpose cannot be opened as another. Like the MFA secrets
 * (src/services/auth-service.ts), stored values become unreadable if
 * SESSION_SECRET is rotated and must then be entered again.
 */
export type SecretPurpose = "sso-client-secret" | "sso-state" | "claimant-link";

function key(purpose: SecretPurpose): Buffer {
  return crypto.createHash("sha256").update(`secret-box:${purpose}:${config.SESSION_SECRET}`).digest();
}

export function sealSecret(purpose: SecretPurpose, plaintext: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key(purpose), iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf-8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64url");
}

/** The plaintext, or null if the value was tampered with, truncated or sealed for another purpose. */
export function openSecret(purpose: SecretPurpose, sealed: string): string | null {
  try {
    const buf = Buffer.from(sealed, "base64url");
    if (buf.length < 29) return null;
    const decipher = crypto.createDecipheriv("aes-256-gcm", key(purpose), buf.subarray(0, 12));
    decipher.setAuthTag(buf.subarray(12, 28));
    return Buffer.concat([decipher.update(buf.subarray(28)), decipher.final()]).toString("utf-8");
  } catch {
    return null;
  }
}
