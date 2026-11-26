import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { toApiResponse } from "@/lib/api-error";
import { parseJsonBody } from "@/lib/api-handler";
import { isProduction } from "@/lib/config";
import { checkRateLimit, clientIpFromHeaders } from "@/security/rate-limit";
import { SSO_STATE_COOKIE, SsoError, startSsoLogin } from "@/services/sso-service";
import { SSO_ERROR_MESSAGES } from "@/lib/sso-messages";

const schema = z.object({ email: z.string().email().max(320) });

/** First step of a login through the tenant's identity provider: where to send the browser. */
export async function POST(req: NextRequest) {
  try {
    const ip = clientIpFromHeaders(req.headers);
    const input = await parseJsonBody(req, schema);

    const rl = await checkRateLimit("login", `sso:${ip}:${input.email.toLowerCase()}`);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: { code: "RATE_LIMITED", message: `Zu viele Anmeldeversuche. Bitte in ${rl.retryAfterSeconds}s erneut versuchen.` } },
        { status: 429 },
      );
    }

    const { authorizationUrl, stateCookie } = await startSsoLogin(input.email);
    const res = NextResponse.json({ redirectUrl: authorizationUrl.toString() });
    res.cookies.set(SSO_STATE_COOKIE, stateCookie, {
      httpOnly: true,
      secure: isProduction,
      // Lax, not strict: the provider sends the browser back with a top-level
      // GET, which lax cookies accompany.
      sameSite: "lax",
      path: "/api/v1/auth/sso",
      maxAge: 10 * 60,
    });
    return res;
  } catch (err) {
    if (err instanceof SsoError) {
      const status = err.code === "PROVIDER_ERROR" ? 502 : 404;
      return NextResponse.json({ error: { code: err.code, message: SSO_ERROR_MESSAGES[err.code] } }, { status });
    }
    return toApiResponse(err);
  }
}
