import { config } from "@/lib/config";
import type { EmailProvider } from "@/emails/types";
import { SmtpEmailProvider } from "@/emails/smtp-provider";
import { ResendEmailProvider } from "@/emails/resend-provider";
import { MockEmailProvider } from "@/emails/mock-provider";

let provider: EmailProvider | null = null;

export function getEmailProvider(): EmailProvider {
  if (!provider) {
    if (config.EMAIL_PROVIDER === "smtp") provider = new SmtpEmailProvider();
    else if (config.EMAIL_PROVIDER === "resend" && config.RESEND_API_KEY) {
      provider = new ResendEmailProvider(config.RESEND_API_KEY);
    } else provider = new MockEmailProvider();
  }
  return provider;
}

export function isEmailConfigured(): boolean {
  if (config.EMAIL_PROVIDER === "smtp") return Boolean(config.SMTP_HOST);
  if (config.EMAIL_PROVIDER === "resend") return Boolean(config.RESEND_API_KEY);
  return true; // mock is always "configured"
}

export * from "@/emails/types";
