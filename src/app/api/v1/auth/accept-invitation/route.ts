import { NextRequest, NextResponse } from "next/server";
import { toApiResponse } from "@/lib/api-error";
import { parseJsonBody } from "@/lib/api-handler";
import { acceptInvitationSchema, acceptInvitation, InvalidInvitationError } from "@/services/tenant-service";
import { checkRateLimit, clientIpFromHeaders } from "@/security/rate-limit";
import { recordAuditLog } from "@/services/audit-service";

/**
 * Completes an invitation (spec §5). Unauthenticated by nature — the token
 * in the link is the credential — but rate limited per IP so the token
 * space cannot be probed, and every failure answers identically so a
 * caller learns nothing about whether a token existed.
 *
 * The tenant and role come from the membership the token resolves to and
 * are never read from the request body.
 */
export async function POST(req: NextRequest) {
  try {
    const ip = clientIpFromHeaders(req.headers);
    const rl = await checkRateLimit("login", `accept-invitation:${ip}`);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: { code: "RATE_LIMITED", message: `Zu viele Versuche. Bitte in ${rl.retryAfterSeconds}s erneut versuchen.` } },
        { status: 429 },
      );
    }

    const input = await parseJsonBody(req, acceptInvitationSchema);
    await acceptInvitation(input);

    return NextResponse.json({ success: true });
  } catch (err) {
    if (err instanceof InvalidInvitationError) {
      await recordAuditLog({
        action: "FAILED_LOGIN",
        result: "FAILURE",
        ip: clientIpFromHeaders(req.headers),
        metadata: { stage: "invitation" },
      });
      return NextResponse.json({ error: { code: "INVALID_INVITATION", message: err.message } }, { status: 400 });
    }
    return toApiResponse(err);
  }
}
