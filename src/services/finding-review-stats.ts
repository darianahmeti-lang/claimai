import { prisma } from "@/lib/prisma";

export interface RuleReviewRow {
  /** Rule code of the finding; null for model hints, which carry none. */
  code: string | null;
  confirmed: number;
  dismissed: number;
  /** Dismissed share in per mille of all reviews of this code. */
  dismissedPermille: number;
  /** Latest reasons given for dismissing, newest first. */
  recentReasons: string[];
}

const REASONS_PER_CODE = 3;

/**
 * How handlers judged the findings of each rule in one tenant: confirmed
 * vs. dismissed since a date, with the latest dismissal reasons. Shows
 * which rules raise findings that do not hold, so they can be sharpened.
 * Claims that were deleted are left out.
 */
export async function findingReviewStats(tenantId: string, since: Date): Promise<RuleReviewRow[]> {
  const where = { tenantId, updatedAt: { gte: since }, claim: { deletedAt: null } };
  const groups = await prisma.findingReview.groupBy({ by: ["code", "decision"], where, _count: { _all: true } });
  const dismissals = await prisma.findingReview.findMany({
    where: { ...where, decision: "DISMISSED", reason: { not: null } },
    select: { code: true, reason: true },
    orderBy: { updatedAt: "desc" },
    take: 500,
  });

  const rows = new Map<string | null, RuleReviewRow>();
  const row = (code: string | null) => {
    let r = rows.get(code);
    if (!r) rows.set(code, (r = { code, confirmed: 0, dismissed: 0, dismissedPermille: 0, recentReasons: [] }));
    return r;
  };
  for (const g of groups) {
    if (g.decision === "CONFIRMED") row(g.code).confirmed += g._count._all;
    else if (g.decision === "DISMISSED") row(g.code).dismissed += g._count._all;
  }
  for (const d of dismissals) {
    const r = rows.get(d.code);
    if (r && d.reason && r.recentReasons.length < REASONS_PER_CODE) r.recentReasons.push(d.reason);
  }
  for (const r of rows.values()) r.dismissedPermille = Math.round((r.dismissed * 1000) / (r.confirmed + r.dismissed));
  return [...rows.values()].sort((a, b) => b.dismissed - a.dismissed || b.dismissedPermille - a.dismissedPermille || (a.code ?? "").localeCompare(b.code ?? ""));
}

/** Start of a review window of `days` days ending now. */
export function reviewWindowStart(days: number, now: Date = new Date()): Date {
  return new Date(now.getTime() - days * 24 * 3600 * 1000);
}
