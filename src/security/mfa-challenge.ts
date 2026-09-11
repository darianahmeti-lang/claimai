import crypto from "node:crypto";
import { isProduction } from "@/lib/config";
import type { NextResponse } from "next/server";

/**
 * Proof that the password step of login already succeeded, carried between
 * the two login requests (spec §6, §177).
 *
 * The second factor must never be usable *instead of* the password. If the
 * MFA endpoint accepted a caller-supplied user id — as it originally did —
 * then anyone who could read another user's id (any MANAGER or AUDITOR can,
 * via the tenant members list, which also shows who has MFA enabled) could
 * attack that account's TOTP directly and never need the password at all,
 * escalating straight to that user's session. So the user is named by this
 * short-lived, HMAC-signed challenge instead, which only the login route
 * issues and only after the password verified.
 *
 * Kept stateless on purpose: the window is short, it is bound to the
 * password check that just happened, and it avoids a schema migration for
 * what is a few-minutes-long handoff.
 */
export const MFA_CHALLENGE_COOKIE = "claimai_mfa";

const CHALLENGE_TTL_MS = 5 * 60 * 1000;

function signingKey(): Buffer {
  // Distinct from the session-cookie key material so a challenge can never
  // be swapped in where a session token is expected, or vice versa.
  return crypto.createHash("sha256").update(`mfa-challenge:${process.env.SESSION_SECRET ?? "dev"}`).digest();
}

function sign(payload: string): string {
  return crypto.createHmac("sha256", signingKey()).update(payload).digest("base64url");
}

export interface MfaChallenge {
  token: string;
  expiresAt: Date;
}

export function issueMfaChallenge(userId: string): MfaChallenge {
  const expiresAt = new Date(Date.now() + CHALLENGE_TTL_MS);
  const payload = `${userId}.${expiresAt.getTime()}`;
  return { token: `${payload}.${sign(payload)}`, expiresAt };
}

/** Returns the user id the challenge names, or null if it is invalid/expired. */
export function readMfaChallenge(token: string | undefined | null): string | null {
  if (!token) return null;

  const lastDot = token.lastIndexOf(".");
  if (lastDot === -1) return null;

  const payload = token.slice(0, lastDot);
  const provided = Buffer.from(token.slice(lastDot + 1));
  const expected = Buffer.from(sign(payload));
  if (provided.length !== expected.length || !crypto.timingSafeEqual(provided, expected)) return null;

  const [userId, expiresAtMs] = payload.split(".");
  if (!userId || !expiresAtMs) return null;
  if (Number(expiresAtMs) < Date.now()) return null;

  return userId;
}

export function setMfaChallengeCookie(res: NextResponse, challenge: MfaChallenge) {
  res.cookies.set(MFA_CHALLENGE_COOKIE, challenge.token, {
    httpOnly: true,
    secure: isProduction,
    sameSite: "lax",
    path: "/",
    expires: challenge.expiresAt,
  });
}

export function clearMfaChallengeCookie(res: NextResponse) {
  res.cookies.set(MFA_CHALLENGE_COOKIE, "", {
    httpOnly: true,
    secure: isProduction,
    sameSite: "lax",
    path: "/",
    expires: new Date(0),
  });
}
