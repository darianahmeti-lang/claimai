import type { Metadata } from "next";
import { SiteHeader } from "@/components/marketing/site-header";
import { SiteFooter } from "@/components/marketing/site-footer";
import { ClaimantReplyForm } from "@/components/claimant/claimant-reply-form";
import { claimantPageData } from "@/services/claimant-request-service";
import { formatDate } from "@/lib/utils";

export const metadata: Metadata = {
  title: "Rückfrage zu Ihrer Schadenmeldung",
  // The URL carries the access token: keep it out of search engines and referrers.
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function ClaimantRequestPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const data = await claimantPageData(token);

  return (
    <>
      <SiteHeader />
      <main className="flex-1 bg-slate-50 py-12">
        <div className="mx-auto max-w-2xl px-4">
          {!data ? (
            <div className="rounded-lg border border-slate-200 bg-white p-6">
              <h1 className="text-xl font-semibold text-slate-900">Link ungültig oder abgelaufen</h1>
              <p className="mt-2 text-slate-600">
                Dieser Link kann nicht mehr verwendet werden. Bitte wenden Sie sich an Ihre Versicherung und geben Sie Ihre
                Schadennummer an.
              </p>
            </div>
          ) : (
            <div className="space-y-6">
              <div>
                <h1 className="text-2xl font-bold text-slate-900">Rückfrage zu Ihrer Schadenmeldung</h1>
                <p className="mt-1 text-slate-600">
                  {data.insurerName} · Schadennummer <span className="font-mono">{data.claimNumber}</span> · {data.claimType} vom{" "}
                  {formatDate(data.incidentDate)}
                </p>
              </div>
              <section aria-labelledby="verlauf" className="rounded-lg border border-slate-200 bg-white p-5">
                <h2 id="verlauf" className="mb-3 text-sm font-semibold text-slate-900">Nachrichten</h2>
                <ul className="space-y-3">
                  {data.messages.map((m) => (
                    <li key={m.id} className={`rounded-md p-3 text-sm ${m.authorType === "CUSTOMER" ? "bg-slate-50" : "border border-slate-200"}`}>
                      <div className="mb-1 text-xs text-slate-500">
                        {m.authorType === "CUSTOMER" ? "Ihre Antwort" : data.insurerName} · {formatDate(m.createdAt)}
                      </div>
                      <p className="whitespace-pre-wrap text-slate-800">{m.body}</p>
                    </li>
                  ))}
                </ul>
              </section>
              <ClaimantReplyForm token={token} />
              <p className="text-xs text-slate-500">
                Dieser Link ist bis {formatDate(data.expiresAt)} gültig. Erlaubt sind PDF, JPG, PNG und HEIC bis 25 MB pro Datei.
                Dokumente werden vor der Bearbeitung auf Schadsoftware geprüft.
              </p>
            </div>
          )}
        </div>
      </main>
      <SiteFooter />
    </>
  );
}
