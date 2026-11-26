import { describe, it, expect, beforeAll, afterAll } from "vitest";
import crypto from "node:crypto";
import { prisma } from "@/lib/prisma";
import { createClaim, transitionClaimStatus, setClaimReserve, setClaimApprovedAmount, listClaims } from "@/services/claim-service";
import { getDashboardKpis, OVERDUE_AFTER_DAYS } from "@/services/dashboard-service";
import { closeAllQueues } from "@/jobs/queue";

/**
 * The claims-department figures. Every aggregate is checked for tenant
 * scoping as well as correctness: a dashboard that forgets its tenant
 * reports another insurer's book, which is the worst possible bug here.
 */
describe("Dashboard KPIs (integration)", () => {
  const suffix = crypto.randomUUID().slice(0, 8);
  let tenantA: string;
  let tenantB: string;
  let agentA: string;
  let otherAgentA: string;

  async function newClaim(tenantId: string, over: Partial<{ amountCents: number; description: string }> = {}) {
    const { claim } = await createClaim(
      tenantId,
      {
        firstName: "KPI",
        lastName: "Test",
        email: `kpi-${crypto.randomUUID()}@example.invalid`,
        claimType: "Fahrzeug",
        incidentDate: new Date().toISOString(),
        description: over.description ?? "Ein Fall für die Kennzahlen.",
        amountCents: over.amountCents,
      },
      { source: "API" },
    );
    return claim;
  }

  beforeAll(async () => {
    const a = await prisma.tenant.create({ data: { name: `KPI A ${suffix}`, slug: `kpi-a-${suffix}` } });
    const b = await prisma.tenant.create({ data: { name: `KPI B ${suffix}`, slug: `kpi-b-${suffix}` } });
    tenantA = a.id;
    tenantB = b.id;

    const u1 = await prisma.user.create({
      data: { email: `kpi1-${suffix}@example.invalid`, passwordHash: "unused", emailVerifiedAt: new Date() },
    });
    agentA = u1.id;
    await prisma.membership.create({ data: { userId: u1.id, tenantId: tenantA, role: "CLAIMS_AGENT", status: "ACTIVE" } });

    const u2 = await prisma.user.create({
      data: { email: `kpi2-${suffix}@example.invalid`, passwordHash: "unused", emailVerifiedAt: new Date() },
    });
    otherAgentA = u2.id;
    await prisma.membership.create({ data: { userId: u2.id, tenantId: tenantA, role: "CLAIMS_AGENT", status: "ACTIVE" } });

    // Tenant A: one claim waiting on the customer, one assigned to agentA,
    // one long-overdue, one with settlement figures.
    const waiting = await newClaim(tenantA);
    await transitionClaimStatus(tenantA, waiting.id, "NEEDS_INFORMATION", { reason: "Belege fehlen", actorUserId: agentA });

    const mine = await newClaim(tenantA);
    await prisma.claim.update({ where: { id: mine.id }, data: { assignedUserId: agentA } });

    const stale = await newClaim(tenantA);
    await prisma.claim.update({
      where: { id: stale.id },
      data: { reportedAt: new Date(Date.now() - (OVERDUE_AFTER_DAYS + 5) * 86_400_000) },
    });

    const money = await newClaim(tenantA, { amountCents: 1_000_00 });
    await setClaimReserve(tenantA, money.id, { userId: agentA, role: "CLAIMS_AGENT" }, 800_00);
    for (const step of ["PROCESSING", "MANUAL_REVIEW", "APPROVED"] as const) {
      await transitionClaimStatus(tenantA, money.id, step, { reason: null, actorUserId: agentA });
    }
    await setClaimApprovedAmount(tenantA, money.id, { userId: agentA, role: "MANAGER" }, { approvedAmountCents: 600_00 });

    // Tenant B: a big book that must never bleed into tenant A's figures.
    for (let i = 0; i < 5; i++) await newClaim(tenantB, { amountCents: 9_999_00 });
  });

  afterAll(async () => {
    const tenants = [tenantA, tenantB];
    await prisma.notification.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.auditLog.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.claimStatusHistory.deleteMany({ where: { claim: { tenantId: { in: tenants } } } });
    await prisma.claim.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.customer.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.membership.deleteMany({ where: { userId: { in: [agentA, otherAgentA] } } });
    await prisma.user.deleteMany({ where: { id: { in: [agentA, otherAgentA] } } });
    await prisma.tenant.deleteMany({ where: { id: { in: tenants } } });
    await closeAllQueues();
    await prisma.$disconnect();
  });

  it("counts claims waiting on the customer", async () => {
    const data = await getDashboardKpis(tenantA);
    expect(data.kpis.needsInformation).toBe(1);
  });

  it("counts claims that have been open too long", async () => {
    const data = await getDashboardKpis(tenantA);
    expect(data.kpis.overdue).toBe(1);
    expect(data.overdueAfterDays).toBe(OVERDUE_AFTER_DAYS);
  });

  it("gives each handler their own queue and nobody else's", async () => {
    const forAgent = await getDashboardKpis(tenantA, agentA);
    const forOther = await getDashboardKpis(tenantA, otherAgentA);
    expect(forAgent.kpis.assignedToMe).toBe(1);
    expect(forOther.kpis.assignedToMe).toBe(0);
  });

  it("omits the personal queue when no user is given", async () => {
    const data = await getDashboardKpis(tenantA);
    expect(data.kpis.assignedToMe).toBeNull();
  });

  it("totals the money per currency and says how many claims it covers", async () => {
    const data = await getDashboardKpis(tenantA);
    const chf = data.amountsByCurrency.find((a) => a.currency === "CHF");
    expect(chf).toBeDefined();
    expect(chf!.reportedCents).toBe(1_000_00);
    expect(chf!.reserveCents).toBe(800_00);
    expect(chf!.approvedCents).toBe(600_00);
    // Only one of tenant A's claims carries an amount — the figure must
    // not pretend to cover the whole book.
    expect(chf!.claimsWithAmount).toBe(1);
  });

  it("never mixes another insurer's book into the figures", async () => {
    const a = await getDashboardKpis(tenantA, agentA);
    const b = await getDashboardKpis(tenantB);

    expect(a.kpis.totalClaims).toBe(4);
    expect(b.kpis.totalClaims).toBe(5);

    const chfA = a.amountsByCurrency.find((x) => x.currency === "CHF")!;
    const chfB = b.amountsByCurrency.find((x) => x.currency === "CHF")!;
    expect(chfA.reportedCents).toBe(1_000_00);
    expect(chfB.reportedCents).toBe(5 * 9_999_00);

    // Tenant B has nobody assigned and nothing overdue of its own.
    expect(b.kpis.overdue).toBe(0);
    expect(b.kpis.needsInformation).toBe(0);
  });

  it("does not leak a personal queue across the tenant boundary", async () => {
    // agentA belongs to tenant A; asking tenant B for their queue must be
    // empty rather than counting their tenant-A work.
    const data = await getDashboardKpis(tenantB, agentA);
    expect(data.kpis.assignedToMe).toBe(0);
  });
  it("figures match the lists they link to, and the daily line covers its whole first day", async () => {
    const c = await prisma.tenant.create({ data: { name: `KPI C ${suffix}`, slug: `kpi-c-${suffix}` } });
    try {
      // A paid claim is done: it counts neither as open nor in anyone's queue.
      for (const status of ["MANUAL_REVIEW", "PAID", "CLOSED"] as const) {
        const claim = await newClaim(c.id);
        await prisma.claim.update({ where: { id: claim.id }, data: { status, assignedUserId: agentA } });
      }
      const data = await getDashboardKpis(c.id, agentA);
      const open = await listClaims(c.id, { openOnly: true });
      const mine = await listClaims(c.id, { openOnly: true, assignedUserId: agentA });
      expect(data.kpis.openClaims).toBe(1);
      expect(open.total).toBe(data.kpis.openClaims);
      expect(mine.total).toBe(data.kpis.assignedToMe);

      // A claim from early on the first day of the window is counted on that day.
      const now = new Date();
      const firstDay = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - 30 * 86_400_000 + 60_000);
      const early = await newClaim(c.id);
      await prisma.claim.update({ where: { id: early.id }, data: { createdAt: firstDay } });
      const series = (await getDashboardKpis(c.id)).claimsPerDay;
      expect(series).toHaveLength(31);
      expect(series[0]).toEqual({ day: firstDay.toISOString().slice(0, 10), count: 1 });
    } finally {
      await prisma.auditLog.deleteMany({ where: { tenantId: c.id } });
      await prisma.emailEvent.deleteMany({ where: { tenantId: c.id } });
      await prisma.claim.deleteMany({ where: { tenantId: c.id } });
      await prisma.customer.deleteMany({ where: { tenantId: c.id } });
      await prisma.tenant.delete({ where: { id: c.id } });
    }
  });
});
