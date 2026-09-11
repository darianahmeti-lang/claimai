import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { toApiResponse } from "@/lib/api-error";
import { parseJsonBody } from "@/lib/api-handler";
import { checkRateLimit, clientIpFromHeaders } from "@/security/rate-limit";
import { getEmailProvider } from "@/emails";
import { renderEmailLayout, escapeHtml } from "@/emails/templates/base";
import { config } from "@/lib/config";

const schema = z.object({
  name: z.string().min(1).max(150),
  email: z.string().email(),
  company: z.string().max(150).optional(),
  message: z.string().min(1).max(3000),
  website: z.string().max(0).optional(), // honeypot
});

export async function POST(req: NextRequest) {
  try {
    const ip = clientIpFromHeaders(req.headers);
    const rl = await checkRateLimit("contact-form", ip);
    if (!rl.allowed) {
      return NextResponse.json({ error: { code: "RATE_LIMITED", message: "Zu viele Anfragen." } }, { status: 429 });
    }

    const input = await parseJsonBody(req, schema);
    if (input.website) return NextResponse.json({ success: true });

    await getEmailProvider().send({
      to: config.SUPPORT_EMAIL,
      subject: `Kontaktanfrage von ${input.name}`,
      html: renderEmailLayout({
        title: "Neue Kontaktanfrage",
        bodyHtml: `<p><strong>${escapeHtml(input.name)}</strong> (${escapeHtml(input.email)}${input.company ? ", " + escapeHtml(input.company) : ""})</p><p>${escapeHtml(input.message)}</p>`,
      }),
      text: `${input.name} (${input.email}): ${input.message}`,
    });

    return NextResponse.json({ success: true });
  } catch (err) {
    return toApiResponse(err);
  }
}
