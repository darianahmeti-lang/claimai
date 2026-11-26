import type { Role } from "@prisma/client";
import { adminMfaRequired } from "@/lib/config";

/**
 * Who must sign in with a second factor.
 *
 * - Super admins and tenant admins, whenever adminMfaRequired() — always in
 *   production. They manage users, roles, API keys, webhooks and SSO, so a
 *   stolen password alone must not be enough.
 * - Every member of a tenant that has switched on `requireMfa`, in every
 *   environment.
 *
 * The requirement is per account: someone who is admin in one tenant and
 * agent in another needs MFA everywhere, so switching tenants cannot step
 * around it.
 *
 * A session meets it when it was opened with ClaimAI's TOTP, or through the
 * customer's SSO, whose provider enforces its own second factor.
 */

export interface MfaSubject {
  globalRole: "SUPER_ADMIN" | "USER";
  memberships: { role: Role; tenant: { requireMfa: boolean } }[];
}

export type MfaReason = "ADMIN" | "TENANT_POLICY";

export function mfaRequirement(subject: MfaSubject): MfaReason | null {
  if (adminMfaRequired()) {
    if (subject.globalRole === "SUPER_ADMIN") return "ADMIN";
    if (subject.memberships.some((m) => m.role === "TENANT_ADMIN")) return "ADMIN";
  }
  if (subject.memberships.some((m) => m.tenant.requireMfa)) return "TENANT_POLICY";
  return null;
}

export function sessionMeetsMfa(session: { mfaVerified: boolean; authMethod: string }): boolean {
  return session.mfaVerified || session.authMethod === "sso";
}

/**
 * Thrown where a request needs a second factor the session lacks. `setup`
 * means the account has none yet; otherwise the user signed in without it
 * and must sign in again.
 */
export class MfaRequiredError extends Error {
  constructor(
    public readonly setup: boolean,
    public readonly reason: MfaReason,
  ) {
    super(setup ? "MFA setup required for this account." : "Session was opened without the second factor.");
  }
}

export const MFA_SETUP_PATH = "/mfa/einrichten";
