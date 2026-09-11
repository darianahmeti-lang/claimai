import Link from "next/link";

export default function NotFound() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-slate-50 px-4 text-center">
      <p className="text-sm font-semibold text-slate-500">404</p>
      <h1 className="mt-2 text-2xl font-bold text-slate-900">Seite nicht gefunden</h1>
      <p className="mt-2 text-slate-600">Die angeforderte Seite existiert nicht oder Sie haben keinen Zugriff darauf.</p>
      <Link href="/" className="mt-6 text-sm font-medium underline">Zurück zur Startseite</Link>
    </main>
  );
}
