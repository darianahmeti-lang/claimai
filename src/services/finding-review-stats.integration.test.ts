import { describe, it, expect, beforeAll, afterAll } from "vitest";
import crypto from "node:crypto";
import { prisma } from "@/lib/prisma";
import { findingReviewStats } from "@/services/finding-review-stats";
import { closeAllQueues } from "@/jobs/queue";

/**
 * Review statistics per rule: counts and latest dismissal reasons of the
 * caller's tenant only, within the period, without deleted claims.
 * Synthetic records only.
 */
describe("Finding review statistics (integration)", () => {
  const suffix = crypto.randomUUID().slice(0, 8);
  let tenantA: string, tenantB: string;
  const since = new Date("2026-01-01");

  async function claimWithRun(tenantId: string, n: number, deleted = false) {
    const customer = await prisma.customer.create({ data: { tenantId, firstName: "Sina", lastName: "Statistik", email: `stat-${n}-${suffix}@example.invalid` } });
    const claim = await prisma.claim.create({
      data: { tenantId, customerId: customer.id, claimNumber: `STAT-${suffix}-${n}`, claimType: "Haushalt", incidentDate: new Date("2026-01-01"), description: "Synthetisch.", deletedAt: deleted ? new Date() : null },
    });
    const run = await prisma.aIRun.create({ data: { tenantId, claimId: claim.id, provider: "mock", model: "mock", promptVersion: "claim-analysis-v2.2", status: "COMPLETED", output: { schemaVersion: 2, findings: [] } } });
    return { claimId: claim.id, aiRunId: run.id };
  }
  async function review(tenantId: string, c: { claimId: string; aiRunId: string }, findingIndex: number, code: string | null, decision: string, reason: string | null = null, updatedAt?: Date) {
    const r = await prisma.findingReview.create({ data: { tenantId, ...c, findingIndex, code, decision, reason } });
    if (updatedAt) await prisma.$executeRaw`UPDATE "FindingReview" SET "updatedAt" = ${updatedAt} WHERE id = ${r.id}`;
  }

  beforeAll(async () => {
    tenantA = (await prisma.tenant.create({ data: { name: `Stat A ${suffix}`, slug: `stat-a-${suffix}` } })).id;
    tenantB = (await prisma.tenant.create({ data: { name: `Stat B ${suffix}`, slug: `stat-b-${suffix}` } })).id;
    const a1 = await claimWithRun(tenantA, 1);
    const a2 = await claimWithRun(tenantA, 2);
    const aDeleted = await claimWithRun(tenantA, 3, true);
    const b1 = await claimWithRun(tenantB, 4);
    await review(tenantA, a1, 0, "AMOUNT_MISMATCH", "DISMISSED", "Teilrechnung, Rest folgt.");
    await review(tenantA, a2, 0, "AMOUNT_MISMATCH", "DISMISSED", "Selbstbehalt abgezogen.");
    await review(tenantA, a1, 1, "AMOUNT_MISMATCH", "CONFIRMED");
    await review(tenantA, a1, 2, "VAT_AMOUNT_MISMATCH", "CONFIRMED");
    await review(tenantA, a2, 1, null, "DISMISSED", "Hinweis unbegründet.");
    await review(tenantA, a2, 2, "VAT_AMOUNT_MISMATCH", "DISMISSED", "Alt, vor dem Zeitraum.", new Date("2025-06-01"));
    await review(tenantA, aDeleted, 0, "AMOUNT_MISMATCH", "DISMISSED", "Gelöschter Fall.");
    await review(tenantB, b1, 0, "AMOUNT_MISMATCH", "DISMISSED", "Anderer Mandant.");
  });

  afterAll(async () => {
    await prisma.claim.deleteMany({ where: { tenantId: { in: [tenantA, tenantB] } } });
    await prisma.customer.deleteMany({ where: { tenantId: { in: [tenantA, tenantB] } } });
    await prisma.tenant.deleteMany({ where: { id: { in: [tenantA, tenantB] } } });
    await closeAllQueues();
    await prisma.$disconnect();
  });

  it("counts per rule within the tenant and period, without deleted claims, most dismissed first", async () => {
    const rows = await findingReviewStats(tenantA, since);
    expect(rows).toEqual([
      { code: "AMOUNT_MISMATCH", confirmed: 1, dismissed: 2, dismissedPermille: 667, recentReasons: expect.arrayContaining(["Teilrechnung, Rest folgt.", "Selbstbehalt abgezogen."]) },
      { code: null, confirmed: 0, dismissed: 1, dismissedPermille: 1000, recentReasons: ["Hinweis unbegründet."] },
      { code: "VAT_AMOUNT_MISMATCH", confirmed: 1, dismissed: 0, dismissedPermille: 0, recentReasons: [] },
    ]);
    const all = JSON.stringify(rows);
    for (const leaked of ["Anderer Mandant.", "Gelöschter Fall.", "Alt, vor dem Zeitraum."]) expect(all).not.toContain(leaked);
  });

  it("returns nothing for a tenant without reviews in the period", async () => {
    expect(await findingReviewStats(tenantB, new Date("2030-01-01"))).toEqual([]);
  });
});
