import Link from "next/link";
import { notFound } from "next/navigation";
import { requireTenantContext, ForbiddenError } from "@/server/tenant-context";
import { assertClaimAccessible } from "@/server/claim-authz";
import { getClaimForTenant, customerClaimView } from "@/services/claim-service";
import { statusChangesAvailableTo } from "@/domain/claim-workflow";
import { ClaimStatusBadge, PriorityBadge } from "@/components/claims/status-badge";
import { ClaimDetailTabs } from "@/components/claims/claim-detail-tabs";
import { formatChf, formatDate } from "@/lib/utils";
import { prisma } from "@/lib/prisma";

export default async function ClaimDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await requireTenantContext();

  let claim;
  try {
    claim = await getClaimForTenant(ctx.tenant.id, id);
    assertClaimAccessible(ctx, claim);
  } catch (err) {
    if (err instanceof ForbiddenError) notFound();
    throw err;
  }

  const isCustomer = ctx.membership.role === "CUSTOMER";
  // Everything passed to the client component ends up in the page payload,
  // so a policyholder only ever receives the allow-listed view.
  const agents = isCustomer
    ? []
    : await prisma.membership.findMany({
        where: { tenantId: ctx.tenant.id, role: { in: ["CLAIMS_AGENT", "MANAGER", "TENANT_ADMIN"] }, status: "ACTIVE" },
        include: { user: { select: { id: true, firstName: true, lastName: true, email: true } } },
      });
  const canManage = ["TENANT_ADMIN", "MANAGER", "CLAIMS_AGENT"].includes(ctx.membership.role);
  // Committing the insurer to a payout, and reopening a settled claim, are
  // management decisions.
  const canApprove = ["TENANT_ADMIN", "MANAGER"].includes(ctx.membership.role);
  // The status changes offered on screen come from the same rules the PATCH
  // route enforces, so a button is never shown for a change the server
  // would refuse. The server still checks every request on its own.
  const statusChanges = statusChangesAvailableTo(ctx.membership.role, claim.status);
  const decisionsReserved = statusChangesAvailableTo("TENANT_ADMIN", claim.status).some((s) => !statusChanges.includes(s));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-mono text-2xl font-semibold text-slate-900">{claim.claimNumber}</h1>
          <p className="text-slate-600">{claim.customer.firstName} {claim.customer.lastName} · {claim.customer.email}</p>
        </div>
        <div className="flex items-center gap-2">
          <ClaimStatusBadge status={claim.status} />
          {!isCustomer && <PriorityBadge priority={claim.priority} />}
          {!isCustomer && (
            <Link href={`/app/claims/${claim.id}/bericht`} className="rounded-md border border-slate-300 bg-white px-3 py-1 text-sm font-medium text-slate-700 hover:bg-slate-50">
              Prüfbericht
            </Link>
          )}
        </div>
      </div>

      <dl className="grid grid-cols-2 gap-4 rounded-lg border border-slate-200 bg-white p-4 text-sm sm:grid-cols-4">
        <div><dt className="text-slate-500">Schadentyp</dt><dd className="font-medium">{claim.claimType}</dd></div>
        <div><dt className="text-slate-500">Betrag</dt><dd className="font-medium">{formatChf(claim.amountCents)}</dd></div>
        <div><dt className="text-slate-500">Eingegangen</dt><dd className="font-medium">{formatDate(claim.createdAt)}</dd></div>
        {!isCustomer && <div><dt className="text-slate-500">Zugewiesen an</dt><dd className="font-medium">{claim.assignedAgent ? `${claim.assignedAgent.firstName ?? ""} ${claim.assignedAgent.lastName ?? ""}`.trim() || claim.assignedAgent.email : "—"}</dd></div>}
      </dl>

      <ClaimDetailTabs
        claim={JSON.parse(JSON.stringify(isCustomer ? customerClaimView(claim) : claim))}
        agents={agents.map((a) => ({ id: a.user.id, name: `${a.user.firstName ?? ""} ${a.user.lastName ?? ""}`.trim() || a.user.email }))}
        canManage={canManage}
        canApprove={canApprove}
        statusChanges={statusChanges}
        decisionsReserved={decisionsReserved}
        isCustomer={isCustomer}
      />
    </div>
  );
}
