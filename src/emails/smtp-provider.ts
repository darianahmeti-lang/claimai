import nodemailer, { type Transporter } from "nodemailer";
import { config } from "@/lib/config";
import type { EmailMessage, EmailProvider } from "@/emails/types";

/**
 * SMTP transactional email provider (spec §14). Points at Mailpit in local
 * dev (http://localhost:8025 to inspect mail) and at a real SMTP relay
 * (or Postmark/SES/SendGrid SMTP endpoints) in staging/production.
 */
export class SmtpEmailProvider implements EmailProvider {
  readonly name = "smtp";
  private transporter: Transporter;

  constructor() {
    this.transporter = nodemailer.createTransport({
      host: config.SMTP_HOST,
      port: config.SMTP_PORT ?? 587,
      secure: config.SMTP_SECURE,
      auth: config.SMTP_USER ? { user: config.SMTP_USER, pass: config.SMTP_PASSWORD } : undefined,
    });
  }

  async send(message: EmailMessage): Promise<void> {
    await this.transporter.sendMail({
      from: config.MAIL_FROM,
      to: message.to,
      subject: message.subject,
      html: message.html,
      text: message.text,
    });
  }
}
