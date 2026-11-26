import { escapeHtml, renderEmailLayout } from "@/emails/templates/base";
import type { EmailMessage } from "@/emails/types";

export interface ClaimantRequestEmailData {
  insurerName: string;
  claimNumber: string;
  question: string;
  link: string;
  expiresAt: Date;
}

/**
 * Question to the person who reported a claim. The subject names only the
 * claim number; the question itself is in the body because the claimant
 * needs it to answer, and the link leads to the answer page.
 */
export function buildClaimantRequestEmail(data: ClaimantRequestEmailData): EmailMessage {
  const subject = `Rückfrage zu Ihrer Schadenmeldung ${data.claimNumber}`;
  const until = data.expiresAt.toLocaleDateString("de-CH", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Europe/Zurich" });
  const bodyHtml = `
    <h1 style="font-size:18px;margin:0 0 16px;">Rückfrage zu Ihrer Schadenmeldung</h1>
    <p>Guten Tag</p>
    <p>Für die Bearbeitung Ihrer Schadenmeldung <strong>${escapeHtml(data.claimNumber)}</strong> bei ${escapeHtml(data.insurerName)} benötigen wir noch Angaben von Ihnen:</p>
    <blockquote style="margin:16px 0;padding:12px 16px;background:#f9fafb;border-left:3px solid #111827;white-space:pre-wrap;">${escapeHtml(data.question)}</blockquote>
    <p>Über den folgenden Link können Sie antworten und Dokumente hochladen. Er ist bis ${escapeHtml(until)} gültig.</p>
    <p style="font-size:12px;color:#6b7280;">Leiten Sie diese E-Mail nicht weiter: Wer den Link kennt, kann zu diesem Fall antworten. Wir fragen Sie nie per E-Mail nach Passwörtern oder Bankdaten.</p>
  `;
  const html = renderEmailLayout({ title: subject, bodyHtml, ctaLabel: "Antworten und Dokumente hochladen", ctaUrl: data.link });
  const text = `Rückfrage zu Ihrer Schadenmeldung ${data.claimNumber} (${data.insurerName})\n\n${data.question}\n\nAntworten und Dokumente hochladen (gültig bis ${until}):\n${data.link}\n\nLeiten Sie diese E-Mail nicht weiter. Wir fragen Sie nie per E-Mail nach Passwörtern oder Bankdaten.`;
  return { to: "", subject, html, text };
}
