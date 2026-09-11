import fs from "node:fs";
import path from "node:path";

/**
 * Recovers the confirmation link from the message the mock email provider
 * wrote for `recipient` (see src/emails/mock-provider.ts, which names each
 * file `<timestamp>-<sanitized recipient>.html`). Lets the E2E tests follow
 * the real signup journey — login is refused until the address is
 * confirmed — instead of reaching into the database to flip the flag.
 */
export function verificationLinkFor(recipient: string): string {
  const outbox = path.join(process.cwd(), ".local-outbox");
  // Addresses are stored (and therefore mailed) lower-cased, so match on
  // the lower-cased form rather than whatever casing the caller used.
  const suffix = `-${recipient.toLowerCase().replace(/[^a-z0-9]/gi, "_")}.html`;
  const newest = fs
    .readdirSync(outbox)
    .filter((f) => f.toLowerCase().endsWith(suffix))
    .sort()
    .pop();
  if (!newest) throw new Error(`No email found in .local-outbox for ${recipient}`);

  const body = fs.readFileSync(path.join(outbox, newest), "utf-8");
  const match = body.match(/\/verify-email\?token=([A-Za-z0-9_%-]+)/);
  if (!match) throw new Error(`No verification link in the email sent to ${recipient}`);
  return `/verify-email?token=${match[1]}`;
}

/** The raw token from that link, for driving the API directly. */
export function verificationTokenFor(recipient: string): string {
  return decodeURIComponent(verificationLinkFor(recipient).split("token=")[1]);
}
