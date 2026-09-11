import { config } from "@/lib/config";
import type { EmailMessage, EmailProvider } from "@/emails/types";

/** Resend transactional email provider (spec §14 alternative provider). */
export class ResendEmailProvider implements EmailProvider {
  readonly name = "resend";

  constructor(private apiKey: string) {}

  async send(message: EmailMessage): Promise<void> {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: config.MAIL_FROM,
        to: [message.to],
        subject: message.subject,
        html: message.html,
        text: message.text,
      }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) {
      throw new Error(`Resend request failed with status ${res.status}`);
    }
  }
}
