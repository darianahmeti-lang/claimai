import { config } from "@/lib/config";
import { renderEmailLayout } from "@/emails/templates/base";
import type { EmailMessage } from "@/emails/types";

export function buildVerifyEmailMessage(to: string, token: string): EmailMessage {
  const url = `${config.APP_URL}/verify-email?token=${encodeURIComponent(token)}`;
  const subject = "Bestätigen Sie Ihre E-Mail-Adresse";
  const html = renderEmailLayout({
    title: subject,
    bodyHtml: `<p>Bitte bestätigen Sie Ihre E-Mail-Adresse, um Ihr ClaimAI-Konto zu aktivieren. Der Link ist 24 Stunden gültig und nur einmal verwendbar.</p>`,
    ctaLabel: "E-Mail bestätigen",
    ctaUrl: url,
  });
  return { to, subject, html, text: `Bestätigen Sie Ihre E-Mail-Adresse: ${url}` };
}

export function buildPasswordResetMessage(to: string, token: string): EmailMessage {
  const url = `${config.APP_URL}/reset-password?token=${encodeURIComponent(token)}`;
  const subject = "Passwort zurücksetzen";
  const html = renderEmailLayout({
    title: subject,
    bodyHtml: `<p>Sie haben ein neues Passwort angefordert. Der Link ist 1 Stunde gültig und nur einmal verwendbar. Falls Sie dies nicht angefordert haben, ignorieren Sie diese E-Mail.</p>`,
    ctaLabel: "Passwort zurücksetzen",
    ctaUrl: url,
  });
  return { to, subject, html, text: `Passwort zurücksetzen: ${url}` };
}

export function buildInvitationMessage(to: string, token: string, tenantName: string, validDays: number): EmailMessage {
  const url = `${config.APP_URL}/einladung?token=${encodeURIComponent(token)}`;
  const subject = `Einladung zu ClaimAI – ${tenantName}`;
  const html = renderEmailLayout({
    title: subject,
    bodyHtml: `<p>Sie wurden eingeladen, für <strong>${tenantName}</strong> mit ClaimAI zu arbeiten. Über den folgenden Link vergeben Sie Ihr Passwort und aktivieren Ihren Zugang. Der Link ist ${validDays} Tage gültig und nur einmal verwendbar.</p>`,
    ctaLabel: "Zugang aktivieren",
    ctaUrl: url,
  });
  return { to, subject, html, text: `Einladung zu ClaimAI (${tenantName}). Zugang aktivieren: ${url}` };
}

export function buildTestEmailMessage(to: string): EmailMessage {
  const subject = "[ClaimAI] Test-E-Mail";
  const html = renderEmailLayout({
    title: subject,
    bodyHtml: `<p>Dies ist eine Test-E-Mail von ClaimAI. Wenn Sie diese Nachricht erhalten haben, ist der E-Mail-Versand korrekt konfiguriert.</p>`,
  });
  return { to, subject, html, text: "Dies ist eine Test-E-Mail von ClaimAI." };
}
