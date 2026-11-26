import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { toApiResponse } from "@/lib/api-error";
import { parseJsonBody } from "@/lib/api-handler";
import { verifyCredentials } from "@/services/auth-service";
import { createSession, setSessionCookie } from "@/security/session";
import { issueMfaChallenge, setMfaChallengeCookie } from "@/security/mfa-challenge";
import { checkRateLimit, clientIpFromHeaders } from "@/security/rate-limit";
import { passwordLoginBlockedBySso } from "@/services/sso-service";

const loginSchema = z.object({ email: z.string().email(), password: z.string().min(1) });

export async function POST(req: NextRequest) {
  try {
    const ip = clientIpFromHeaders(req.headers);
    const input = await parseJsonBody(req, loginSchema);

    const rl = await checkRateLimit("login", `${ip}:${input.email.toLowerCase()}`);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: { code: "RATE_LIMITED", message: `Zu viele Anmeldeversuche. Bitte in ${rl.retryAfterSeconds}s erneut versuchen.` } },
        { status: 429 },
      );
    }

    // Where the company has made its identity provider mandatory, a password
    // must not be a second way in — whoever leaves the company loses access
    // when their provider account is disabled.
    if (await passwordLoginBlockedBySso(input.email)) {
      return NextResponse.json(
        { error: { code: "SSO_REQUIRED", message: "Für Ihre Firma ist die Anmeldung über das Firmenkonto vorgeschrieben. Bitte nutzen Sie «Mit Firmenkonto anmelden»." } },
        { status: 403 },
      );
    }

    const result = await verifyCredentials(input.email, input.password, ip);

    if (result.status === "INVALID_CREDENTIALS") {
      return NextResponse.json({ error: { code: "INVALID_CREDENTIALS", message: "E-Mail oder Passwort ist falsch." } }, { status: 401 });
    }
    if (result.status === "LOCKED") {
      return NextResponse.json({ error: { code: "ACCOUNT_LOCKED", message: "Konto vorübergehend gesperrt. Bitte später erneut versuchen." } }, { status: 423 });
    }
    if (result.status === "EMAIL_NOT_VERIFIED") {
      return NextResponse.json(
        { error: { code: "EMAIL_NOT_VERIFIED", message: "Bitte bestätigen Sie zuerst Ihre E-Mail-Adresse. Den Link finden Sie in Ihrem Postfach." } },
        { status: 403 },
      );
    }
    if (result.status === "MFA_REQUIRED") {
      // The user is named by a signed, short-lived challenge cookie rather
      // than by an id in the response body — see src/security/mfa-challenge.ts.
      const res = NextResponse.json({ mfaRequired: true });
      setMfaChallengeCookie(res, issueMfaChallenge(result.userId!));
      return res;
    }

    const payload = await createSession({ userId: result.userId!, ip, userAgent: req.headers.get("user-agent"), mfaVerified: false });
    const res = NextResponse.json({ mfaRequired: false });
    setSessionCookie(res, payload);
    return res;
  } catch (err) {
    return toApiResponse(err);
  }
}
