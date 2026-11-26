import { NextRequest, NextResponse } from "next/server";
import { config, isProduction } from "@/lib/config";
import { logger } from "@/lib/logger";
import { clientIpFromHeaders } from "@/security/rate-limit";
import { createSession, setSessionCookie } from "@/security/session";
import { ACTIVE_TENANT_COOKIE } from "@/server/tenant-context";
import { SSO_STATE_COOKIE, SsoError, finishSsoLogin } from "@/services/sso-service";

function clearStateCookie(res: NextResponse) {
  res.cookies.set(SSO_STATE_COOKIE, "", {
    httpOnly: true,
    secure: isProduction,
    sameSite: "lax",
    path: "/api/v1/auth/sso",
    expires: new Date(0),
  });
}

/**
 * Where the identity provider sends the browser back. Every outcome is a
 * redirect: into the app with a session, or back to the login page with an
 * error code the page turns into a sentence (src/lib/sso-messages.ts).
 */
export async function GET(req: NextRequest) {
  const ip = clientIpFromHeaders(req.headers);
  try {
    const { userId, tenantId } = await finishSsoLogin(
      req.nextUrl.searchParams,
      req.cookies.get(SSO_STATE_COOKIE)?.value,
      ip,
    );

    // ClaimAI's own second factor is not part of this login; the provider
    // enforces its own. The session records that honestly — and its
    // authMethod lets an MFA requirement count the provider's factor.
    const payload = await createSession({
      userId,
      ip,
      userAgent: req.headers.get("user-agent"),
      mfaVerified: false,
      authMethod: "sso",
    });
    const res = NextResponse.redirect(new URL("/app/dashboard", config.APP_URL));
    setSessionCookie(res, payload);
    // Land in the tenant whose provider vouched for the user.
    res.cookies.set(ACTIVE_TENANT_COOKIE, tenantId, { httpOnly: true, secure: isProduction, sameSite: "lax", path: "/" });
    clearStateCookie(res);
    return res;
  } catch (err) {
    const code = err instanceof SsoError ? err.code : "PROVIDER_ERROR";
    if (!(err instanceof SsoError)) logger.error("SSO callback failed", { errorMessage: String(err).slice(0, 300) });
    const target = new URL("/login", config.APP_URL);
    target.searchParams.set("sso_error", code);
    const res = NextResponse.redirect(target);
    clearStateCookie(res);
    return res;
  }
}
