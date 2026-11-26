"use client";

import Link from "next/link";

/**
 * Errors inside the app keep the navigation (this renders within the app
 * layout), so the person can retry or go elsewhere. No error details are
 * shown; the server log has them under the digest. retry() fetches the
 * page again from the server (reset() would only re-render the failed result).
 */
export default function AppError({ error, retry }: { error: unknown; retry: () => void }) {
  const digest = typeof error === "object" && error !== null && "digest" in error ? String((error as { digest?: unknown }).digest ?? "") : "";
  return (
    <div role="alert" className="mx-auto max-w-lg rounded-lg border border-slate-200 bg-white p-8 text-center">
      <h1 className="text-xl font-semibold text-slate-900">Diese Ansicht konnte nicht geladen werden</h1>
      <p className="mt-2 text-slate-600">Bitte versuchen Sie es erneut. Bleibt der Fehler bestehen, wenden Sie sich an den Support.</p>
      {digest && <p className="mt-2 text-xs text-slate-500">Fehlercode: {digest}</p>}
      <div className="mt-6 flex justify-center gap-3">
        <button onClick={() => retry()} className="rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800">
          Erneut versuchen
        </button>
        <Link href="/app/dashboard" className="rounded-md border border-slate-300 px-4 py-2 text-sm font-medium hover:bg-slate-50">
          Zum Dashboard
        </Link>
      </div>
    </div>
  );
}
