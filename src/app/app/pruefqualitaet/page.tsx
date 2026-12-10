import { notFound } from "next/navigation";
import { requireTenantContext } from "@/server/tenant-context";
import { findingReviewStats } from "@/services/finding-review-stats";

/**
 * Prüfqualität: per rule, how often handlers confirmed or dismissed its
 * findings in the last 90 days, with the latest reasons for dismissing.
 * For admins, managers and auditors; counts and reasons of this tenant only.
 */
const DAYS = 90;
const WATCH = { minReviews: 3, permille: 500 };

export default async function ReviewQualityPage() {
  const ctx = await requireTenantContext();
  if (!["TENANT_ADMIN", "MANAGER", "AUDITOR"].includes(ctx.membership.role)) notFound();
  const since = new Date(Date.now() - DAYS * 24 * 3600 * 1000);
  const rows = await findingReviewStats(ctx.tenant.id, since);
  const total = rows.reduce((s, r) => s + r.confirmed + r.dismissed, 0);

  return (
    <div className="max-w-4xl space-y-4">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900">Prüfqualität</h1>
        <p className="text-sm text-slate-600">
          Wie die Sachbearbeitung die Befunde der letzten {DAYS} Tage bewertet hat, je Regel. Regeln, deren Befunde oft verworfen
          werden, sind Kandidaten zum Nachschärfen.
        </p>
      </div>
      {total === 0 ? (
        <p className="rounded-lg border border-slate-200 bg-white p-4 text-sm text-slate-500">
          Noch keine bewerteten Befunde. Befunde werden in der Prüfansicht eines Falls bestätigt oder verworfen.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">Bewertete Befunde je Regel</caption>
            <thead className="bg-slate-50 text-xs text-slate-500">
              <tr>
                <th className="px-3 py-2 font-medium">Regel</th>
                <th className="px-3 py-2 text-right font-medium">Bestätigt</th>
                <th className="px-3 py-2 text-right font-medium">Verworfen</th>
                <th className="px-3 py-2 text-right font-medium">Anteil verworfen</th>
                <th className="px-3 py-2 font-medium">Letzte Begründungen fürs Verwerfen</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const reviews = r.confirmed + r.dismissed;
                const watch = reviews >= WATCH.minReviews && r.dismissedPermille >= WATCH.permille;
                return (
                  <tr key={r.code ?? "model"} className="border-t border-slate-100 align-top" data-testid="rule-quality-row">
                    <td className="px-3 py-2">
                      {r.code ? <span className="font-mono text-xs">{r.code}</span> : <span className="text-slate-600">KI-Hinweise (ohne Regelcode)</span>}
                      {watch && <div className="mt-1 text-xs font-medium text-amber-700">Nachschärfen prüfen</div>}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{r.confirmed}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{r.dismissed}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{(r.dismissedPermille / 10).toFixed(0)} %</td>
                    <td className="px-3 py-2 text-xs text-slate-600">
                      {r.recentReasons.length ? (
                        <ul className="space-y-0.5">
                          {r.recentReasons.map((reason, i) => (
                            <li key={i}>«{reason}»</li>
                          ))}
                        </ul>
                      ) : (
                        "–"
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-xs text-slate-500">
        «Nachschärfen prüfen» erscheint ab {WATCH.minReviews} Bewertungen, wenn mindestens die Hälfte verworfen wurde. Wenige Bewertungen
        sind kein verlässliches Mass.
      </p>
    </div>
  );
}
