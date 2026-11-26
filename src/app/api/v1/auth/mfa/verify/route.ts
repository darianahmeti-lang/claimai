import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { toApiResponse } from "@/lib/api-error";
import { parseJsonBody } from "@/lib/api-handler";
import { verifyMfaCode } from "@/services/auth-service";
import { createSession, setSessionCookie } from "@/security/session";
import { MFA_CHALLENGE_COOKIE, readMfaChallenge, clearMfaChallengeCookie } from "@/security/mfa-challenge";
import { recordAuditLog } from "@/services/audit-service";
import { checkRateLimit, clientIpFromHeaders } from "@/security/rate-limit";

const schema = z.object({ code: z.string().min(6).max(20) });

/** Second step of login after a password has already been verified (spec §6, §177). */
export async function POST(req: NextRequest) {
  try {
    const ip = clientIpFromHeaders(req.headers);
    const input = await parseJsonBody(req, schema);

    // Never trust a caller-supplied user id here: that would let the second
    // factor stand in for the password entirely (see mfa-challenge.ts).
    const userId = readMfaChallenge(req.cookies.get(MFA_CHALLENGE_COOKIE)?.value);
    if (!userId) {
      return NextResponse.json(
        { error: { code: "MFA_CHALLENGE_EXPIRED", message: "Die Anmeldung ist abgelaufen. Bitte melden Sie sich erneut an." } },
        { status: 401 },
      );
    }

    const rl = await checkRateLimit("login", `mfa:${ip}:${userId}`);
    const perUser = await checkRateLimit("mfa-user", userId);
    if (!rl.allowed || !perUser.allowed) {
      return NextResponse.json({ error: { code: "RATE_LIMITED", message: "Zu viele Versuche." } }, { status: 429 });
    }

    const ok = await verifyMfaCode(userId, input.code);
    if (!ok) {
      await recordAuditLog({ actorUserId: userId, action: "FAILED_LOGIN", ip, result: "FAILURE", metadata: { stage: "mfa" } });
      return NextResponse.json({ error: { code: "INVALID_MFA_CODE", message: "Der Code ist ungültig." } }, { status: 401 });
    }

    const payload = await createSession({ userId, ip, userAgent: req.headers.get("user-agent"), mfaVerified: true });
    await recordAuditLog({ actorUserId: userId, action: "USER_LOGIN", ip, metadata: { mfa: true } });

    const res = NextResponse.json({ success: true });
    setSessionCookie(res, payload);
    clearMfaChallengeCookie(res);
    return res;
  } catch (err) {
    return toApiResponse(err);
  }
}
