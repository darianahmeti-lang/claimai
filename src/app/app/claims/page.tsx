import Link from "next/link";
import { requireTenantContext } from "@/server/tenant-context";
import { listClaims } from "@/services/claim-service";
import { ClaimStatusBadge, PriorityBadge, STATUS_LABEL } from "@/components/claims/status-badge";
import { formatChf, formatDate } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";
import type { ClaimStatus } from "@prisma/client";

export default async function ClaimsListPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const params = await searchParams;
  const ctx = await requireTenantContext();

  const isCustomer = ctx.membership.role === "CUSTOMER";

  const result = await listClaims(ctx.tenant.id, {
    // Restricting in the query rather than filtering the page afterwards:
    // post-filtering a paginated result silently returns short pages.
    restrictToCustomerUserId: isCustomer ? ctx.session.userId : undefined,
    status: (params.status as ClaimStatus) || undefined,
    assignedUserId: params.assignedUserId || undefined,
    search: params.search || undefined,
    page: Number(params.page) || 1,
  });

  const claims = result.items;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold text-slate-900">{isCustomer ? "Meine Fälle" : "Fälle"}</h1>
        {!isCustomer && (
          <Link href="/app/claims/new" className={buttonVariants({ size: "sm" })}>Fall erfassen</Link>
        )}
      </div>

      <form className="flex flex-wrap gap-2" action="/app/claims">
        <input
          name="search"
          defaultValue={params.search}
          placeholder="Suche: Schadennummer, Name, E-Mail…"
          className="h-9 w-64 rounded-md border border-slate-300 px-3 text-sm"
        />
        <select name="status" defaultValue={params.status} className="h-9 rounded-md border border-slate-300 px-2 text-sm">
          <option value="">Alle Status</option>
          {Object.entries(STATUS_LABEL).map(([value, label]) => (
            <option key={value} value={value}>{label}</option>
          ))}
        </select>
        {!isCustomer && (
          <label className="flex h-9 items-center gap-2 rounded-md border border-slate-300 px-3 text-sm">
            <input
              type="checkbox"
              name="assignedUserId"
              value={ctx.session.userId}
              defaultChecked={params.assignedUserId === ctx.session.userId}
            />
            Nur meine Fälle
          </label>
        )}
        <button className="h-9 rounded-md border border-slate-300 px-3 text-sm hover:bg-slate-50">Filtern</button>
      </form>

      {claims.length === 0 ? (
        <div className="rounded-lg border border-dashed border-slate-300 p-12 text-center text-slate-500">
          Noch keine Schadenfälle.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500">
              <tr>
                <th className="px-4 py-2">Nummer</th>
                <th className="px-4 py-2">Kunde</th>
                <th className="px-4 py-2">Typ</th>
                <th className="px-4 py-2">Betrag</th>
                <th className="px-4 py-2">Status</th>
                <th className="px-4 py-2">Priorität</th>
                <th className="px-4 py-2">Eingegangen</th>
              </tr>
            </thead>
            <tbody>
              {claims.map((claim) => (
                <tr key={claim.id} className="border-t border-slate-100 hover:bg-slate-50">
                  <td className="px-4 py-2">
                    <Link href={`/app/claims/${claim.id}`} className="font-mono font-medium text-slate-900 hover:underline">
                      {claim.claimNumber}
                    </Link>
                  </td>
                  <td className="px-4 py-2">{claim.customer.firstName} {claim.customer.lastName}</td>
                  <td className="px-4 py-2">{claim.claimType}</td>
                  <td className="px-4 py-2">{formatChf(claim.amountCents)}</td>
                  <td className="px-4 py-2"><ClaimStatusBadge status={claim.status} /></td>
                  <td className="px-4 py-2"><PriorityBadge priority={claim.priority} /></td>
                  <td className="px-4 py-2 text-slate-500">{formatDate(claim.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-xs text-slate-400">
        {result.total} Fälle insgesamt · Seite {result.page}
      </p>
    </div>
  );
}
