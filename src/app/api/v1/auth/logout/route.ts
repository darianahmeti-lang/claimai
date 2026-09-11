import { NextResponse } from "next/server";
import { toApiResponse } from "@/lib/api-error";
import { getCurrentSession, revokeSession, clearSessionCookie } from "@/security/session";
import { recordAuditLog } from "@/services/audit-service";

export async function POST() {
  try {
    const session = await getCurrentSession();
    if (session) {
      await revokeSession(session.sessionId);
      await recordAuditLog({ actorUserId: session.userId, action: "USER_LOGOUT" });
    }
    const res = NextResponse.json({ success: true });
    clearSessionCookie(res);
    return res;
  } catch (err) {
    return toApiResponse(err);
  }
}
