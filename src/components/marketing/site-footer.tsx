import Link from "next/link";

export function SiteFooter() {
  return (
    <footer className="border-t border-slate-200 bg-slate-50">
      <div className="mx-auto max-w-6xl px-4 py-10 text-sm text-slate-500">
        <div className="grid gap-8 sm:grid-cols-2 md:grid-cols-4">
          <div>
            <div className="mb-2 font-bold text-slate-900">ClaimAI</div>
            <p>AI-powered Claims Operations für Versicherungen, Broker und Schadenabteilungen.</p>
          </div>
          <div>
            <div className="mb-2 font-semibold text-slate-700">Produkt</div>
            <ul className="space-y-1">
              <li><Link href="/product" className="hover:text-slate-900">Produkt</Link></li>
              <li><Link href="/pricing" className="hover:text-slate-900">Preise</Link></li>
              <li><Link href="/security" className="hover:text-slate-900">Sicherheit</Link></li>
            </ul>
          </div>
          <div>
            <div className="mb-2 font-semibold text-slate-700">Rechtliches</div>
            <ul className="space-y-1">
              <li><Link href="/privacy" className="hover:text-slate-900">Datenschutz</Link></li>
              <li><Link href="/terms" className="hover:text-slate-900">AGB</Link></li>
              <li><Link href="/impressum" className="hover:text-slate-900">Impressum</Link></li>
            </ul>
          </div>
          <div>
            <div className="mb-2 font-semibold text-slate-700">Kontakt</div>
            <ul className="space-y-1">
              <li><Link href="/contact" className="hover:text-slate-900">Demo anfragen</Link></li>
            </ul>
          </div>
        </div>
        <p className="mt-8 text-xs text-slate-400">
          © {new Date().getFullYear()} ClaimAI. ClaimAI ist mit Datenschutz- und Security-Kontrollen konzipiert, die
          die Umsetzung gesetzlicher Anforderungen unterstützen. Es handelt sich nicht um eine rechtliche Zusicherung
          der Konformität mit dem Schweizer DSG, der DSGVO oder einer sonstigen Zertifizierung (z. B. ISO 27001, SOC 2).
        </p>
      </div>
    </footer>
  );
}
