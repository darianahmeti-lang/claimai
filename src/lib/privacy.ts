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

/** A file's type for logs, without the name (names of uploads often contain people's names). */
export function fileKind(filename: string): string {
  const dot = filename.lastIndexOf(".");
  return dot > 0 && dot < filename.length - 1 ? filename.slice(dot + 1).toLowerCase().slice(0, 10) : "unknown";
}

/** Placeholder address for an anonymised record; unique per record, never deliverable (.invalid). */
export function anonymisedEmail(id: string): string {
  return `geloescht-${id}@deleted.invalid`;
}

export const ANONYMISED_EMAIL_SUFFIX = "@deleted.invalid";
