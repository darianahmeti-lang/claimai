"use client";

export default function ErrorPage({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-slate-50 px-4 text-center">
      <p className="text-sm font-semibold text-slate-500">500</p>
      <h1 className="mt-2 text-2xl font-bold text-slate-900">Ein Fehler ist aufgetreten</h1>
      <p className="mt-2 text-slate-600">Bitte versuchen Sie es erneut. Falls das Problem bestehen bleibt, kontaktieren Sie den Support.</p>
      <button onClick={() => reset()} className="mt-6 text-sm font-medium underline">Erneut versuchen</button>
    </main>
  );
}
