import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { toApiResponse } from "@/lib/api-error";
import { parseJsonBody } from "@/lib/api-handler";
import { requestPasswordReset } from "@/services/auth-service";
import { checkRateLimit, clientIpFromHeaders } from "@/security/rate-limit";

const schema = z.object({ email: z.string().email() });

export async function POST(req: NextRequest) {
  try {
    const ip = clientIpFromHeaders(req.headers);
    const input = await parseJsonBody(req, schema);
    const rl = await checkRateLimit("password-reset", `${ip}:${input.email.toLowerCase()}`);
    if (!rl.allowed) {
      return NextResponse.json({ error: { code: "RATE_LIMITED", message: "Zu viele Anfragen." } }, { status: 429 });
    }
    await requestPasswordReset(input.email);
    return NextResponse.json({ message: "Falls die E-Mail-Adresse existiert, wurde eine Nachricht versendet." });
  } catch (err) {
    return toApiResponse(err);
  }
}
