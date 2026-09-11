import { NextRequest, NextResponse } from "next/server";
import { toApiResponse } from "@/lib/api-error";
import { parseJsonBody } from "@/lib/api-handler";
import { registerSchema, registerUser } from "@/services/auth-service";
import { checkRateLimit, clientIpFromHeaders } from "@/security/rate-limit";

export async function POST(req: NextRequest) {
  try {
    const ip = clientIpFromHeaders(req.headers);
    const rl = await checkRateLimit("login", `register:${ip}`);
    if (!rl.allowed) {
      return NextResponse.json({ error: { code: "RATE_LIMITED", message: "Zu viele Registrierungsversuche." } }, { status: 429 });
    }

    const input = await parseJsonBody(req, registerSchema);
    await registerUser(input);

    // Always the same response, regardless of whether the account already
    // existed, so registration cannot be used to enumerate accounts.
    return NextResponse.json({ message: "Falls die E-Mail-Adresse gültig ist, wurde eine Bestätigungs-E-Mail versendet." });
  } catch (err) {
    return toApiResponse(err);
  }
}
