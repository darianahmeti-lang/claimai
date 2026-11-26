import { prisma } from "@/lib/prisma";
import { TERMINAL_CLAIM_STATUSES } from "@/domain/claim-status-label";

/**
 * A claim sitting in a non-terminal status for longer than this is shown
 * as overdue. A flat default rather than a per-tenant setting: no insurer
 * has configured an SLA here yet, and an arbitrary configurable number
 * would only look more precise than it is.
 */
export const OVERDUE_AFTER_DAYS = 14;

const TERMINAL_STATUSES = TERMINAL_CLAIM_STATUSES;

/** Dashboard KPIs & chart data (spec §17), all scoped to the current tenant. */
export async function getDashboardKpis(tenantId: string, forUserId?: string) {
  const overdueBefore = new Date(Date.now() - OVERDUE_AFTER_DAYS * 86_400_000);

  const [open, newLast7d, aiReview, manualReview, closed, byStatus, byType, total] = await Promise.all([
    prisma.claim.count({ where: { tenantId, deletedAt: null, status: { notIn: [...TERMINAL_STATUSES] } } }),
    prisma.claim.count({ where: { tenantId, deletedAt: null, createdAt: { gte: new Date(Date.now() - 7 * 86_400_000) } } }),
    prisma.claim.count({ where: { tenantId, deletedAt: null, status: "AI_REVIEW" } }),
    prisma.claim.count({ where: { tenantId, deletedAt: null, status: "MANUAL_REVIEW" } }),
    prisma.claim.count({ where: { tenantId, deletedAt: null, status: { in: ["CLOSED", "APPROVED", "REJECTED"] } } }),
    prisma.claim.groupBy({ by: ["status"], where: { tenantId, deletedAt: null }, _count: true }),
    prisma.claim.groupBy({ by: ["claimType"], where: { tenantId, deletedAt: null }, _count: true }),
    prisma.claim.count({ where: { tenantId, deletedAt: null } }),
  ]);

  // Every one of these carries tenantId — a dashboard aggregate that
  // forgot it would quietly report another insurer's book.
  const [needsInformation, overdue, mine, amounts] = await Promise.all([
    prisma.claim.count({ where: { tenantId, deletedAt: null, status: "NEEDS_INFORMATION" } }),
    prisma.claim.count({
      where: { tenantId, deletedAt: null, status: { notIn: [...TERMINAL_STATUSES] }, reportedAt: { lt: overdueBefore } },
    }),
    forUserId
      ? prisma.claim.count({
          where: { tenantId, deletedAt: null, assignedUserId: forUserId, status: { notIn: [...TERMINAL_STATUSES] } },
        })
      : Promise.resolve(null),
    // Grouped by currency, never summed across them: adding CHF and EUR
    // cents together would produce a confident-looking wrong number.
    prisma.claim.groupBy({
      by: ["currency"],
      where: { tenantId, deletedAt: null },
      _sum: { amountCents: true, reserveAmountCents: true, approvedAmountCents: true },
      _count: { amountCents: true },
    }),
  ]);

  const closedClaims = await prisma.claim.findMany({
    where: { tenantId, deletedAt: null, closedAt: { not: null } },
    select: { createdAt: true, closedAt: true },
    take: 500,
    orderBy: { closedAt: "desc" },
  });
  const avgProcessingHours =
    closedClaims.length > 0
      ? Math.max(
          0,
          closedClaims.reduce((sum, c) => sum + (c.closedAt!.getTime() - c.createdAt.getTime()), 0) / closedClaims.length / 3_600_000,
        )
      : null;

  const last30Days = await prisma.$queryRaw<{ day: string; count: bigint }[]>`
    SELECT to_char(date_trunc('day', "createdAt"), 'YYYY-MM-DD') as day, count(*)::bigint as count
    FROM "Claim"
    WHERE "tenantId" = ${tenantId} AND "deletedAt" IS NULL AND "createdAt" >= date_trunc('day', now()) - interval '30 days'
    GROUP BY 1 ORDER BY 1 ASC
  `;

  return {
    kpis: {
      openClaims: open,
      newLast7Days: newLast7d,
      aiReview,
      manualReview,
      closed,
      totalClaims: total,
      avgProcessingHours,
      needsInformation,
      overdue,
      /** Null when the caller is not a person with a personal queue. */
      assignedToMe: mine,
    },
    amountsByCurrency: amounts.map((row) => ({
      currency: row.currency,
      reportedCents: row._sum.amountCents ?? 0,
      reserveCents: row._sum.reserveAmountCents ?? 0,
      approvedCents: row._sum.approvedAmountCents ?? 0,
      // Sums ignore claims with no amount recorded, so say how many were
      // actually counted rather than implying the figure covers the book.
      claimsWithAmount: row._count.amountCents,
    })),
    overdueAfterDays: OVERDUE_AFTER_DAYS,
    byStatus: byStatus.map((r) => ({ status: r.status, count: r._count })),
    byType: byType.map((r) => ({ claimType: r.claimType, count: r._count })),
    claimsPerDay: fillDailySeries(last30Days.map((r) => ({ day: r.day, count: Number(r.count) })), new Date()),
  };
}

/**
 * One point per calendar day (UTC, like the query) for the last `days` days,
 * ending today: days without claims count 0 instead of being skipped, so the
 * line does not suggest activity between two busy days.
 */
export function fillDailySeries(rows: { day: string; count: number }[], today: Date, days = 31): { day: string; count: number }[] {
  const byDay = new Map(rows.map((r) => [r.day, r.count]));
  const end = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  return Array.from({ length: days }, (_, i) => {
    const day = new Date(end - (days - 1 - i) * 86_400_000).toISOString().slice(0, 10);
    return { day, count: byDay.get(day) ?? 0 };
  });
}
