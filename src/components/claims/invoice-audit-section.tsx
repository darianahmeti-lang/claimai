import type { InvoiceAudit } from "@/ai/analysis/invoice-audit";
import type { ComparisonOutcome } from "@/domain/invoice/compare";
import { formatRappen } from "@/domain/invoice/money";

/**
 * Invoice and quote checks of an AI run: how much of each document could be
 * checked against its own text, and the quote compared line by line with
 * the invoice. The findings themselves are listed with the other findings.
 */
const OUTCOME: Record<ComparisonOutcome, { label: string; tone: string }> = {
  UNCHANGED: { label: "wie offeriert", tone: "text-slate-600" },
  PRICE_CHANGED: { label: "Preis geändert", tone: "text-amber-700" },
  QUANTITY_CHANGED: { label: "Menge geändert", tone: "text-amber-700" },
  TOTAL_CHANGED: { label: "Betrag geändert", tone: "text-amber-700" },
  NEW_IN_INVOICE: { label: "neu in Rechnung", tone: "text-amber-700" },
  NOT_INVOICED: { label: "nicht verrechnet", tone: "text-slate-600" },
  UNCLEAR: { label: "Zuordnung unklar", tone: "text-blue-700" },
};

export function InvoiceAuditSection({ audit }: { audit: InvoiceAudit }) {
  const c = audit.comparison;
  return (
    <div className="space-y-3">
      <ul className="space-y-1">
        {audit.documents.map((d) => (
          <li key={d.documentId} className="flex flex-wrap items-baseline gap-x-2 text-sm">
            <strong>{d.kind === "INVOICE" ? "Rechnung" : "Offerte"}</strong>
            <span className="text-slate-600">{d.filename ?? d.documentId}</span>
            <span className="text-xs text-slate-500">
              {d.checkedLines} von {d.totalLines} Positionen nachgerechnet · Totale {d.totalsChecked ? "geprüft" : "nicht vollständig im Text bestätigt"} ·{" "}
              {d.findings.filter((f) => f.severity !== "INFO").length} Befund(e)
            </span>
          </li>
        ))}
      </ul>
      {c && (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <caption className="pb-1 text-left text-xs text-slate-500">
              Offerte {formatRappen(c.estimateTotalRappen)} → Rechnung {formatRappen(c.invoiceTotalRappen)} ({c.deltaRappen >= 0 ? "+" : ""}
              {formatRappen(c.deltaRappen)}
              {c.deltaPermille !== null ? `, ${c.deltaPermille >= 0 ? "+" : ""}${(c.deltaPermille / 10).toFixed(1)} %` : ""}); Beträge ohne MWST
            </caption>
            <thead className="text-xs text-slate-500">
              <tr>
                <th className="py-1 pr-3 font-medium">Ergebnis</th>
                <th className="py-1 pr-3 font-medium">Position</th>
                <th className="py-1 text-right font-medium">Differenz</th>
              </tr>
            </thead>
            <tbody>
              {c.rows.map((r, i) => (
                <tr key={i} className="border-t border-slate-100 align-top">
                  <td className={`py-1 pr-3 text-xs font-medium ${OUTCOME[r.outcome].tone}`}>{OUTCOME[r.outcome].label}</td>
                  <td className="py-1 pr-3">{r.message}</td>
                  <td className="py-1 text-right tabular-nums">{r.totalDeltaRappen ? formatRappen(r.totalDeltaRappen) : "–"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-xs text-slate-500">
        Nachgerechnet werden nur Zahlen, die wörtlich im Dokument stehen. Abweichungen sind Hinweise für die Prüfung, keine Entscheidung.
      </p>
    </div>
  );
}
