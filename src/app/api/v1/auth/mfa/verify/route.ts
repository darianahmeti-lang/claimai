import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { toApiResponse } from "@/lib/api-error";
import { parseJsonBody } from "@/lib/api-handler";
import { verifyMfaCode } from "@/services/auth-service";
import { createSession, setSessionCookie } from "@/security/session";
import { recordAuditLog } from "@/services/audit-service";
import { checkRateLimit, clientIpFromHeaders } from "@/security/rate-limit";

const schema = z.object({ userId: z.string().uuid(), code: z.string().min(6).max(20) });

/** Second step of login after a password has already been verified (spec §6, §177). */
export async function POST(req: NextRequest) {
  try {
    const ip = clientIpFromHeaders(req.headers);
    const input = await parseJsonBody(req, schema);

    const rl = await checkRateLimit("login", `mfa:${ip}:${input.userId}`);
    if (!rl.allowed) {
      return NextResponse.json({ error: { code: "RATE_LIMITED", message: "Zu viele Versuche." } }, { status: 429 });
    }

    const ok = await verifyMfaCode(input.userId, input.code);
    if (!ok) {
      await recordAuditLog({ actorUserId: input.userId, action: "FAILED_LOGIN", ip, result: "FAILURE", metadata: { stage: "mfa" } });
      return NextResponse.json({ error: { code: "INVALID_MFA_CODE", message: "Der Code ist ungültig." } }, { status: 401 });
    }

    const payload = await createSession({ userId: input.userId, ip, userAgent: req.headers.get("user-agent"), mfaVerified: true });
    await recordAuditLog({ actorUserId: input.userId, action: "USER_LOGIN", ip, metadata: { mfa: true } });

    const res = NextResponse.json({ success: true });
    setSessionCookie(res, payload);
    return res;
  } catch (err) {
    return toApiResponse(err);
  }
}
