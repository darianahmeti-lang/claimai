/**
 * Shown while the dashboard's figures load. Only here: a loading boundary
 * starts streaming with status 200, and pages that answer "not found"
 * (a claim of another tenant, an unknown id) must still send a real 404.
 */
export default function AppLoading() {
  return (
    <div role="status" aria-live="polite" className="space-y-4">
      <span className="sr-only">Wird geladen…</span>
      <div className="h-8 w-48 animate-pulse rounded-md bg-slate-200" aria-hidden="true" />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6" aria-hidden="true">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="h-24 animate-pulse rounded-lg bg-slate-200" />
        ))}
      </div>
      <div className="h-64 animate-pulse rounded-lg bg-slate-200" aria-hidden="true" />
    </div>
  );
}
