import { randomBytes } from "node:crypto";

/**
 * Data-minimisation helpers for what ClaimAI writes about people into logs
 * and the audit trail.
 */

/** "rita.rueckfrage@example.ch" → "r***@example.ch": enough to tell recipients apart by domain, not to contact them. */
export function maskEmail(email: string | null | undefined): string {
  if (!email) return "";
  const at = email.lastIndexOf("@");
  if (at <= 0) return "***";
  return `${email[0]}***${email.slice(at)}`;
}

/** Masks every e-mail address inside a text (error messages from mail servers or identity providers). */
export function maskEmailsInText(text: string): string {
  return text.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, (m) => maskEmail(m));
}

const KNOWN_FILE_KINDS = new Set(["pdf", "jpg", "jpeg", "png", "heic", "heif"]);

/**
 * A file's type for logs, without the name (names of uploads often contain
 * people's names). Only known types are named; anything after the last dot
 * could itself be part of a name ("Bericht.Meier").
 */
export function fileKind(filename: string): string {
  const dot = filename.lastIndexOf(".");
  if (dot <= 0 || dot === filename.length - 1) return "unknown";
  const ext = filename.slice(dot + 1).toLowerCase();
  return KNOWN_FILE_KINDS.has(ext) ? ext : "other";
}

export const ANONYMISED_EMAIL_SUFFIX = "@deleted.invalid";

/**
 * Placeholder address for an anonymised record: never deliverable (.invalid)
 * and with a random part, so nobody can take it in advance by registering
 * it (User.email is unique; a taken placeholder would stop the anonymisation).
 */
export function anonymisedEmail(id: string): string {
  return `geloescht-${id}-${randomBytes(6).toString("hex")}${ANONYMISED_EMAIL_SUFFIX}`;
}

/** Addresses reserved for anonymised records; refused for registration and invitations. */
export function isReservedEmail(email: string): boolean {
  return email.trim().toLowerCase().endsWith(ANONYMISED_EMAIL_SUFFIX);
}
