import { prisma } from "@/lib/prisma";

/** Dashboard KPIs & chart data (spec §17), all scoped to the current tenant. */
export async function getDashboardKpis(tenantId: string) {
  const [open, newLast7d, aiReview, manualReview, closed, byStatus, byType, total] = await Promise.all([
    prisma.claim.count({ where: { tenantId, deletedAt: null, status: { notIn: ["CLOSED", "ARCHIVED", "REJECTED"] } } }),
    prisma.claim.count({ where: { tenantId, deletedAt: null, createdAt: { gte: new Date(Date.now() - 7 * 86_400_000) } } }),
    prisma.claim.count({ where: { tenantId, deletedAt: null, status: "AI_REVIEW" } }),
    prisma.claim.count({ where: { tenantId, deletedAt: null, status: "MANUAL_REVIEW" } }),
    prisma.claim.count({ where: { tenantId, deletedAt: null, status: { in: ["CLOSED", "APPROVED", "REJECTED"] } } }),
    prisma.claim.groupBy({ by: ["status"], where: { tenantId, deletedAt: null }, _count: true }),
    prisma.claim.groupBy({ by: ["claimType"], where: { tenantId, deletedAt: null }, _count: true }),
    prisma.claim.count({ where: { tenantId, deletedAt: null } }),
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
    WHERE "tenantId" = ${tenantId} AND "deletedAt" IS NULL AND "createdAt" >= now() - interval '30 days'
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
    },
    byStatus: byStatus.map((r) => ({ status: r.status, count: r._count })),
    byType: byType.map((r) => ({ claimType: r.claimType, count: r._count })),
    claimsPerDay: last30Days.map((r) => ({ day: r.day, count: Number(r.count) })),
  };
}
