import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { toApiResponse } from "@/lib/api-error";
import { parseJsonBody } from "@/lib/api-handler";
import { getCurrentSession } from "@/security/session";
import { UnauthorizedError } from "@/server/tenant-context";
import { beginMfaSetup, confirmMfaSetup, disableMfa } from "@/services/auth-service";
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

export async function DELETE() {
  try {
    const session = await getCurrentSession();
    if (!session) throw new UnauthorizedError();
    await disableMfa(session.userId);
    return NextResponse.json({ success: true });
  } catch (err) {
    return toApiResponse(err);
  }
}
