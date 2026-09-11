/** Escapes a value for safe interpolation into HTML email bodies (spec §66, §92). */
export function escapeHtml(value: unknown): string {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

export function renderEmailLayout(opts: { title: string; bodyHtml: string; ctaLabel?: string; ctaUrl?: string }): string {
  const cta =
    opts.ctaLabel && opts.ctaUrl
      ? `<tr><td style="padding-top:24px;">
           <a href="${escapeHtml(opts.ctaUrl)}" style="background:#111827;color:#ffffff;text-decoration:none;padding:12px 24px;border-radius:6px;font-weight:600;display:inline-block;">${escapeHtml(opts.ctaLabel)}</a>
         </td></tr>`
      : "";

  return `<!doctype html>
<html lang="de-CH">
<head><meta charset="utf-8"><title>${escapeHtml(opts.title)}</title></head>
<body style="margin:0;padding:0;background:#f4f5f7;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#111827;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:32px 16px;">
    <tr><td align="center">
      <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:8px;overflow:hidden;border:1px solid #e5e7eb;">
        <tr><td style="background:#111827;padding:20px 32px;">
          <span style="color:#ffffff;font-size:18px;font-weight:700;letter-spacing:-0.02em;">ClaimAI</span>
        </td></tr>
        <tr><td style="padding:32px;font-size:14px;line-height:1.6;">
          ${opts.bodyHtml}
          ${cta}
        </td></tr>
        <tr><td style="padding:16px 32px;background:#f9fafb;font-size:12px;color:#6b7280;">
          Diese Nachricht wurde automatisch von ClaimAI versendet. AI-gestützte Vorschläge werden von einem Menschen geprüft, bevor eine Entscheidung getroffen wird.
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
}
