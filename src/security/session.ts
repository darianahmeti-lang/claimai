import { cookies, headers } from "next/headers";
import { prisma } from "@/lib/prisma";
import { config, isProduction } from "@/lib/config";
import { generateSecureToken, hashToken } from "@/security/password";
import type { NextResponse } from "next/server";

export interface CreateSessionInput {
  userId: string;
  ip?: string | null;
  userAgent?: string | null;
  mfaVerified: boolean;
  /** "sso" for a login through the tenant's identity provider. */
  authMethod?: "password" | "sso";
}

export interface SessionCookiePayload {
  token: string;
  expiresAt: Date;
}

/** Creates a DB-backed session record and returns the raw cookie token. */
export async function createSession(input: CreateSessionInput): Promise<SessionCookiePayload> {
  const token = generateSecureToken(32);
  const tokenHash = hashToken(token);
  const expiresAt = new Date(Date.now() + config.SESSION_TTL_HOURS * 60 * 60 * 1000);

  await prisma.session.create({
    data: {
      userId: input.userId,
      tokenHash,
      ip: input.ip ?? undefined,
      userAgent: input.userAgent ?? undefined,
      expiresAt,
      mfaVerified: input.mfaVerified,
      authMethod: input.authMethod ?? "password",
    },
  });

  return { token, expiresAt };
}

export function cookieOptions(expiresAt: Date) {
  return {
    httpOnly: true,
    secure: isProduction,
    sameSite: "lax" as const,
    path: "/",
    expires: expiresAt,
  };
}

/** Sets the session cookie on a NextResponse (used from Route Handlers). */
export function setSessionCookie(res: NextResponse, payload: SessionCookiePayload) {
  res.cookies.set(config.SESSION_COOKIE_NAME, payload.token, cookieOptions(payload.expiresAt));
}

export function clearSessionCookie(res: NextResponse) {
  res.cookies.set(config.SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    secure: isProduction,
    sameSite: "lax",
    path: "/",
    expires: new Date(0),
  });
}

export interface AuthenticatedSession {
  sessionId: string;
  userId: string;
  mfaVerified: boolean;
  authMethod: string;
  user: {
    id: string;
    email: string;
    firstName: string | null;
    lastName: string | null;
    globalRole: "SUPER_ADMIN" | "USER";
    mfaEnabled: boolean;
    emailVerifiedAt: Date | null;
  };
}

/** Reads and validates the current session from cookies (Server Components / Route Handlers). */
export async function getCurrentSession(): Promise<AuthenticatedSession | null> {
  // A request carrying an Authorization header is a programmatic client and
  // skips the CSRF check in the middleware. It must therefore never be
  // authenticated by the session cookie as well — otherwise adding any
  // Authorization header to a browser request would turn the CSRF check off
  // for a cookie-authenticated call. Such requests authenticate with an API
  // key, on the endpoints that accept one (src/server/api-key-auth.ts).
  if ((await headers()).get("authorization")) return null;

  const jar = await cookies();
  const token = jar.get(config.SESSION_COOKIE_NAME)?.value;
  if (!token) return null;

  const tokenHash = hashToken(token);
  const session = await prisma.session.findUnique({
    where: { tokenHash },
    include: { user: true },
  });

  if (!session) return null;
  if (session.revokedAt) return null;
  const now = Date.now();
  if (session.expiresAt.getTime() < now) return null;
  if (session.user.deletedAt) return null;
  // Idle timeout: a session left alone (an unlocked office PC) ends on its
  // own. Refreshed at most once a minute, not on every request.
  const idleMs = now - session.lastSeenAt.getTime();
  if (idleMs > config.SESSION_IDLE_MINUTES * 60_000) return null;
  if (idleMs > 60_000) {
    await prisma.session.update({ where: { id: session.id }, data: { lastSeenAt: new Date(now) } }).catch(() => undefined);
  }

  return {
    sessionId: session.id,
    userId: session.userId,
    mfaVerified: session.mfaVerified,
    authMethod: session.authMethod,
    user: {
      id: session.user.id,
      email: session.user.email,
      firstName: session.user.firstName,
      lastName: session.user.lastName,
      globalRole: session.user.globalRole,
      mfaEnabled: session.user.mfaEnabled,
      emailVerifiedAt: session.user.emailVerifiedAt,
    },
  };
}

export async function revokeSession(sessionId: string) {
  await prisma.session.update({ where: { id: sessionId }, data: { revokedAt: new Date() } });
}

/** Revokes every session for a user (spec §73: forced logout on password/MFA/security changes). */
export async function revokeAllSessionsForUser(userId: string) {
  await prisma.session.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}
