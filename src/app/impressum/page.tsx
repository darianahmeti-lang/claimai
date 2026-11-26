import type { ReactNode } from "react";
import { SiteHeader } from "@/components/marketing/site-header";
import { SiteFooter } from "@/components/marketing/site-footer";
import { LegalEntityMissingNotice } from "@/components/marketing/legal-entity";
import { getLegalEntity } from "@/lib/legal-entity";

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-1 border-b border-slate-100 py-3 sm:grid-cols-3">
      <dt className="font-medium text-slate-700">{label}</dt>
      <dd className="whitespace-pre-line text-slate-900 sm:col-span-2">{children}</dd>
    </div>
  );
}

export default function ImpressumPage() {
  const entity = getLegalEntity();

  return (
    <>
      <SiteHeader />
      <main className="flex-1">
        <article className="mx-auto max-w-3xl px-4 py-16">
          <h1 className="text-3xl font-bold text-slate-900">Impressum</h1>
          {entity ? (
            <dl className="mt-8 text-sm">
              <Row label="Anbieter">{entity.name}</Row>
              <Row label="Adresse">{entity.address}</Row>
              <Row label="E-Mail">
                <a href={`mailto:${entity.email}`} className="underline">
                  {entity.email}
                </a>
              </Row>
              {entity.phone && <Row label="Telefon">{entity.phone}</Row>}
              {entity.representatives && <Row label="Vertretungsberechtigt">{entity.representatives}</Row>}
              {entity.registerEntry && <Row label="Handelsregister / UID">{entity.registerEntry}</Row>}
              {entity.vatId && <Row label="MWST-Nummer">{entity.vatId}</Row>}
            </dl>
          ) : (
            <LegalEntityMissingNotice />
          )}
        </article>
      </main>
      <SiteFooter />
    </>
  );
}
