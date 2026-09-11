import { config } from "@/lib/config";
import { escapeHtml, renderEmailLayout } from "@/emails/templates/base";
import type { EmailMessage } from "@/emails/types";

export interface ClaimNotificationData {
  claimNumber: string;
  claimId: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string | null;
  claimType: string;
  amountFormatted: string | null;
  description: string;
  documentCount: number;
  aiStatus: string;
  createdAt: Date;
}

/**
 * Internal "new claim" notification (spec §14, §113, §114). Subject line
 * carries only the claim number — no sensitive claim details — per spec
 * §114/§115; full details live behind an authenticated case link.
 */
export function buildClaimNotificationEmail(data: ClaimNotificationData): EmailMessage {
  const subject = `[ClaimAI TEST] Neue Schadenmeldung ${data.claimNumber}`;
  const caseUrl = `${config.APP_URL}/app/claims/${data.claimId}`;

  const bodyHtml = `
    <h1 style="font-size:18px;margin:0 0 16px;">Neue Schadenmeldung eingegangen</h1>
    <table role="presentation" width="100%" style="font-size:14px;">
      <tr><td style="padding:4px 0;color:#6b7280;width:160px;">Schadennummer</td><td style="padding:4px 0;font-weight:600;">${escapeHtml(data.claimNumber)}</td></tr>
      <tr><td style="padding:4px 0;color:#6b7280;">Eingegangen am</td><td style="padding:4px 0;">${escapeHtml(data.createdAt.toISOString())}</td></tr>
      <tr><td style="padding:4px 0;color:#6b7280;">Kunde</td><td style="padding:4px 0;">${escapeHtml(data.customerName)}</td></tr>
      <tr><td style="padding:4px 0;color:#6b7280;">E-Mail</td><td style="padding:4px 0;">${escapeHtml(data.customerEmail)}</td></tr>
      <tr><td style="padding:4px 0;color:#6b7280;">Telefon</td><td style="padding:4px 0;">${escapeHtml(data.customerPhone ?? "—")}</td></tr>
      <tr><td style="padding:4px 0;color:#6b7280;">Schadentyp</td><td style="padding:4px 0;">${escapeHtml(data.claimType)}</td></tr>
      <tr><td style="padding:4px 0;color:#6b7280;">Schadensumme</td><td style="padding:4px 0;">${escapeHtml(data.amountFormatted ?? "—")}</td></tr>
      <tr><td style="padding:4px 0;color:#6b7280;">Dokumente</td><td style="padding:4px 0;">${data.documentCount}</td></tr>
      <tr><td style="padding:4px 0;color:#6b7280;">AI-Status</td><td style="padding:4px 0;">${escapeHtml(data.aiStatus)}</td></tr>
    </table>
    <p style="margin-top:16px;color:#374151;">${escapeHtml(data.description).slice(0, 400)}</p>
    <p style="margin-top:16px;font-size:12px;color:#9ca3af;">Diese Test-Benachrichtigung wird an die konfigurierte Testadresse gesendet (TEST_RECIPIENT). In Produktion geht sie an die hinterlegte Claims-E-Mail-Adresse des Tenants.</p>
  `;

  const html = renderEmailLayout({
    title: subject,
    bodyHtml,
    ctaLabel: "Fall öffnen",
    ctaUrl: caseUrl,
  });

  const text = `Neue Schadenmeldung ${data.claimNumber}\nKunde: ${data.customerName} (${data.customerEmail})\nSchadentyp: ${data.claimType}\nBetrag: ${data.amountFormatted ?? "—"}\nDokumente: ${data.documentCount}\nFall öffnen: ${caseUrl}`;

  return { to: "", subject, html, text };
}
