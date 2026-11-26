import Link from "next/link";
import { requireTenantContext } from "@/server/tenant-context";
import { listClaims, listClaimTypes } from "@/services/claim-service";
import { ClaimStatusBadge, PriorityBadge, STATUS_LABEL } from "@/components/claims/status-badge";
import { formatChf, formatDate } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";
import { PRIORITY_LABEL } from "@/domain/labels";
import { CLAIM_TYPES } from "@/domain/claim-input";
import { ClaimPriority, ClaimStatus } from "@prisma/client";

const PAGE_SIZE = 25;

/** Only known codes reach the query; anything else in the URL is ignored instead of failing the page. */
function pick<T extends string>(allowed: readonly T[], value: string | undefined): T | undefined {
  return value && (allowed as readonly string[]).includes(value) ? (value as T) : undefined;
}

export default async function ClaimsListPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const params = await searchParams;
  const ctx = await requireTenantContext();

  const isCustomer = ctx.membership.role === "CUSTOMER";
  // Same roles as POST /api/v1/claims; read-only roles get no button that would end in a refusal.
  const canCreate = ["TENANT_ADMIN", "MANAGER", "CLAIMS_AGENT"].includes(ctx.membership.role);
  const status = pick(Object.values(ClaimStatus), params.status);
  const priority = isCustomer ? undefined : pick(Object.values(ClaimPriority), params.priority);
  // Policyholders only get the standard types: the tenant's other types would describe other people's claims.
  const claimTypes = isCustomer ? [...CLAIM_TYPES] : await listClaimTypes(ctx.tenant.id);
  const claimType = pick(claimTypes, params.claimType);
  const mine = !isCustomer && params.mine === "1";
  const openOnly = params.open === "1";
  const search = params.search?.trim() || undefined;
  const requestedPage = Math.max(Number.parseInt(params.page ?? "1", 10) || 1, 1);

  const result = await listClaims(ctx.tenant.id, {
    // Restricting in the query rather than filtering the page afterwards:
    // post-filtering a paginated result silently returns short pages.
    restrictToCustomerUserId: isCustomer ? ctx.session.userId : undefined,
    status,
    priority,
    claimType,
    assignedUserId: mine ? ctx.session.userId : undefined,
    openOnly,
    search,
    page: requestedPage,
    pageSize: PAGE_SIZE,
  });

  const claims = result.items;
  const pages = Math.max(Math.ceil(result.total / result.pageSize), 1);
  const filtered = Boolean(status || priority || claimType || mine || openOnly || search);
  const outOfRange = result.total > 0 && claims.length === 0;

  const hrefFor = (page: number) => {
    const q = new URLSearchParams();
    if (search) q.set("search", search);
    if (status) q.set("status", status);
    if (priority) q.set("priority", priority);
    if (claimType) q.set("claimType", claimType);
    if (mine) q.set("mine", "1");
    if (openOnly) q.set("open", "1");
    if (page > 1) q.set("page", String(page));
    const s = q.toString();
    return s ? `/app/claims?${s}` : "/app/claims";
  };

  const control = "h-9 rounded-md border border-slate-300 bg-white px-2 text-sm";

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold text-slate-900">{isCustomer ? "Meine Fälle" : "Fälle"}</h1>
        {canCreate && (
          <Link href="/app/claims/new" className={buttonVariants({ size: "sm" })}>Fall erfassen</Link>
        )}
      </div>

      <form className="flex flex-wrap items-end gap-2" action="/app/claims" role="search" aria-label="Fälle filtern">
        <div className="w-full sm:w-64">
          <label htmlFor="f-search" className="sr-only">Suche</label>
          <input
            id="f-search"
            name="search"
            type="search"
            defaultValue={search}
            placeholder="Schadennummer, Police, Name, E-Mail"
            className={`${control} w-full px-3`}
          />
        </div>
        <div>
          <label htmlFor="f-status" className="sr-only">Status</label>
          <select id="f-status" name="status" defaultValue={status ?? ""} className={control}>
            <option value="">Alle Status</option>
            {Object.entries(STATUS_LABEL).map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="f-type" className="sr-only">Schadentyp</label>
          <select id="f-type" name="claimType" defaultValue={claimType ?? ""} className={control}>
            <option value="">Alle Schadentypen</option>
            {claimTypes.map((t) => (
              <option key={t} value={t}>{t}</option>
            ))}
          </select>
        </div>
        {!isCustomer && (
          <>
            <div>
              <label htmlFor="f-priority" className="sr-only">Priorität</label>
              <select id="f-priority" name="priority" defaultValue={priority ?? ""} className={control}>
                <option value="">Alle Prioritäten</option>
                {Object.values(ClaimPriority).map((p) => (
                  <option key={p} value={p}>{PRIORITY_LABEL[p]}</option>
                ))}
              </select>
            </div>
            <label className={`${control} flex items-center gap-2 px-3`}>
              <input type="checkbox" name="mine" value="1" defaultChecked={mine} />
              Nur meine Fälle
            </label>
          </>
        )}
        <label className={`${control} flex items-center gap-2 px-3`}>
          <input type="checkbox" name="open" value="1" defaultChecked={openOnly} />
          Nur offene
        </label>
        <button className={`${control} px-3 font-medium hover:bg-slate-50`}>Filtern</button>
        {filtered && (
          <Link href="/app/claims" className="h-9 px-2 text-sm leading-9 text-slate-600 underline hover:text-slate-900">
            Filter zurücksetzen
          </Link>
        )}
      </form>

      {claims.length === 0 ? (
        <div className="rounded-lg border border-dashed border-slate-300 bg-white p-12 text-center text-slate-600">
          {outOfRange ? (
            <>
              <p>Diese Seite gibt es nicht (insgesamt {pages} {pages === 1 ? "Seite" : "Seiten"}).</p>
              <Link href={hrefFor(1)} className="mt-2 inline-block text-sm underline">Zur ersten Seite</Link>
            </>
          ) : filtered ? (
            <>
              <p>Keine Fälle für diese Filter.</p>
              <Link href="/app/claims" className="mt-2 inline-block text-sm underline">Alle Fälle anzeigen</Link>
            </>
          ) : (
            <p>Noch keine Schadenfälle.</p>
          )}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full min-w-[48rem] text-sm">
            <caption className="sr-only">Schadenfälle, neueste zuerst</caption>
            <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500">
              <tr>
                <th scope="col" className="px-4 py-2">Nummer</th>
                <th scope="col" className="px-4 py-2">Kunde</th>
                <th scope="col" className="px-4 py-2">Typ</th>
                <th scope="col" className="px-4 py-2 text-right">Betrag</th>
                <th scope="col" className="px-4 py-2">Status</th>
                {!isCustomer && <th scope="col" className="px-4 py-2">Priorität</th>}
                {!isCustomer && <th scope="col" className="px-4 py-2">Zugewiesen</th>}
                <th scope="col" className="px-4 py-2">Eingegangen</th>
              </tr>
            </thead>
            <tbody>
              {claims.map((claim) => (
                <tr key={claim.id} className="border-t border-slate-100 hover:bg-slate-50">
                  <td className="whitespace-nowrap px-4 py-2">
                    <Link href={`/app/claims/${claim.id}`} className="font-mono font-medium text-slate-900 underline-offset-2 hover:underline">
                      {claim.claimNumber}
                    </Link>
                  </td>
                  <td className="px-4 py-2">{claim.customer.firstName} {claim.customer.lastName}</td>
                  <td className="px-4 py-2">{claim.claimType}</td>
                  <td className="whitespace-nowrap px-4 py-2 text-right tabular-nums">{formatChf(claim.amountCents)}</td>
                  <td className="px-4 py-2"><ClaimStatusBadge status={claim.status} /></td>
                  {!isCustomer && <td className="px-4 py-2"><PriorityBadge priority={claim.priority} /></td>}
                  {!isCustomer && (
                    <td className="px-4 py-2 text-slate-600">
                      {claim.assignedAgent ? [claim.assignedAgent.firstName, claim.assignedAgent.lastName].filter(Boolean).join(" ") || claim.assignedAgent.email : "—"}
                    </td>
                  )}
                  <td className="whitespace-nowrap px-4 py-2 text-slate-500">{formatDate(claim.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <nav aria-label="Seiten" className="flex flex-wrap items-center justify-between gap-2 text-sm text-slate-600">
        <p>
          {result.total} {result.total === 1 ? "Fall" : "Fälle"}
          {pages > 1 && !outOfRange && ` · Seite ${result.page} von ${pages}`}
        </p>
        {pages > 1 && (
          <div className="flex gap-2">
            {result.page > 1 && !outOfRange ? (
              <Link href={hrefFor(result.page - 1)} className="rounded-md border border-slate-300 bg-white px-3 py-1.5 hover:bg-slate-50" rel="prev">
                Zurück
              </Link>
            ) : (
              <span className="rounded-md border border-slate-200 px-3 py-1.5 text-slate-400" aria-disabled="true">Zurück</span>
            )}
            {result.page < pages ? (
              <Link href={hrefFor(result.page + 1)} className="rounded-md border border-slate-300 bg-white px-3 py-1.5 hover:bg-slate-50" rel="next">
                Weiter
              </Link>
            ) : (
              <span className="rounded-md border border-slate-200 px-3 py-1.5 text-slate-400" aria-disabled="true">Weiter</span>
            )}
          </div>
        )}
      </nav>
    </div>
  );
}
