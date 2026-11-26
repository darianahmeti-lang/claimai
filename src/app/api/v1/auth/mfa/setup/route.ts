import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { toApiResponse } from "@/lib/api-error";
import { parseJsonBody } from "@/lib/api-handler";
import { getCurrentSession } from "@/security/session";
import { UnauthorizedError, ForbiddenError, listMembershipsForUser } from "@/server/tenant-context";
import { beginMfaSetup, confirmMfaSetup, disableMfa, verifyMfaCode } from "@/services/auth-service";
import { mfaRequirement } from "@/server/mfa-policy";
import { ApiError } from "@/lib/api-error";
import QRCode from "qrcode";

export async function POST() {
  try {
    const session = await getCurrentSession();
    if (!session) throw new UnauthorizedError();
    const { otpauthUrl, base32Secret } = await beginMfaSetup(session.userId);
    const qrCodeDataUrl = await QRCode.toDataURL(otpauthUrl);
    return NextResponse.json({ base32Secret, qrCodeDataUrl });
  } catch (err) {
    return toApiResponse(err);
  }
}

const confirmSchema = z.object({ base32Secret: z.string().min(10), code: z.string().min(6).max(10) });

export async function PATCH(req: NextRequest) {
  try {
    const session = await getCurrentSession();
    if (!session) throw new UnauthorizedError();
    const input = await parseJsonBody(req, confirmSchema);
    const recoveryCodes = await confirmMfaSetup(session.userId, input.base32Secret, input.code);
    return NextResponse.json({ recoveryCodes });
  } catch (err) {
    return toApiResponse(err);
  }
}

const disableSchema = z.object({ code: z.string().min(6).max(20) });

/**
 * Turning the second factor off. It used to need nothing but a session, so
 * whoever got hold of one could strip the account's MFA. It now takes a
 * current code (or a recovery code), and is refused outright while the
 * account is required to use MFA.
 */
export async function DELETE(req: NextRequest) {
  try {
    const session = await getCurrentSession();
    if (!session) throw new UnauthorizedError();
    const input = await parseJsonBody(req, disableSchema);

    const memberships = await listMembershipsForUser(session.userId);
    if (mfaRequirement({ globalRole: session.user.globalRole, memberships })) {
      throw new ForbiddenError(
        "MFA is mandatory for this account.",
        "Die Zwei-Faktor-Authentifizierung ist für Ihr Konto Pflicht und kann nicht deaktiviert werden.",
      );
    }
    if (!(await verifyMfaCode(session.userId, input.code))) {
      throw new ApiError(400, "INVALID_MFA_CODE", "Der Code ist ungültig.");
    }
    await disableMfa(session.userId);
    return NextResponse.json({ success: true });
  } catch (err) {
    return toApiResponse(err);
  }
}
