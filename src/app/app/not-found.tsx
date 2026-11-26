import Link from "next/link";

/**
 * A claim of another insurer, another policyholder's claim and an unknown
 * id all end here alike, inside the app layout. The text does not say which.
 */
export default function AppNotFound() {
  return (
    <div className="mx-auto max-w-lg rounded-lg border border-slate-200 bg-white p-8 text-center">
      <h1 className="text-xl font-semibold text-slate-900">Nicht gefunden</h1>
      <p className="mt-2 text-slate-600">Diesen Eintrag gibt es nicht, oder Sie haben keinen Zugriff darauf.</p>
      <Link href="/app/claims" className="mt-6 inline-block rounded-md border border-slate-300 px-4 py-2 text-sm font-medium hover:bg-slate-50">
        Zur Fallliste
      </Link>
    </div>
  );
}
