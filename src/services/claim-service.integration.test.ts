import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { prisma } from "@/lib/prisma";
import { createClaim, listClaims, getClaimForTenant } from "@/services/claim-service";
import { ForbiddenError } from "@/server/tenant-context";
import { closeAllQueues } from "@/jobs/queue";
import crypto from "node:crypto";

/**
 * Integration tests against a real Postgres database (spec §122, §57):
 * tenant isolation and idempotent claim submission are the two most
 * security/correctness-critical behaviors in the whole system, so they are
 * tested against the actual DB layer, not mocked.
 */
describe("ClaimService (integration)", () => {
  let tenantA: string;
  let tenantB: string;

  beforeAll(async () => {
    const a = await prisma.tenant.create({ data: { name: "Test Tenant A", slug: `test-a-${crypto.randomUUID()}` } });
    const b = await prisma.tenant.create({ data: { name: "Test Tenant B", slug: `test-b-${crypto.randomUUID()}` } });
    tenantA = a.id;
    tenantB = b.id;
  });

  afterAll(async () => {
    await prisma.claim.deleteMany({ where: { tenantId: { in: [tenantA, tenantB] } } });
    await prisma.customer.deleteMany({ where: { tenantId: { in: [tenantA, tenantB] } } });
    await prisma.tenant.deleteMany({ where: { id: { in: [tenantA, tenantB] } } });
    await closeAllQueues();
    await prisma.$disconnect();
  });

  const baseInput = {
    firstName: "Sandra",
    lastName: "Muster",
    email: "sandra@example.invalid",
    claimType: "Fahrzeug",
    incidentDate: new Date().toISOString(),
    description: "Ein Testschaden für die Integrationstests.",
  };

  it("creates a claim with a globally unique, formatted claim number", async () => {
    const { claim } = await createClaim(tenantA, baseInput, { source: "API" });
    expect(claim.claimNumber).toMatch(/^CL-\d{4}-\d{6}$/);
    expect(claim.status).toBe("RECEIVED");
  });

  it("numbers one tenant's claims without revealing how many other tenants received in between", async () => {
    // Claims of two tenants alternate; tenant A's numbers must not run on in small steps.
    const numbersA: number[] = [];
    for (let i = 0; i < 6; i++) {
      numbersA.push(Number((await createClaim(tenantA, baseInput, { source: "API" })).claim.claimNumber.slice(-6)));
      await createClaim(tenantB, { ...baseInput, email: "other@example.invalid" }, { source: "API" });
    }
    const steps = numbersA.slice(1).map((n, i) => Math.abs(n - numbersA[i]));
    expect(steps.filter((d) => d <= 2).length).toBeLessThan(2);
  });

  it("is idempotent on idempotencyKey — a retried submission never creates a duplicate", async () => {
    const idempotencyKey = crypto.randomUUID();
    const first = await createClaim(tenantA, { ...baseInput, idempotencyKey }, { source: "API" });
    const second = await createClaim(tenantA, { ...baseInput, idempotencyKey }, { source: "API" });

    expect(second.isDuplicate).toBe(true);
    expect(second.claim.id).toBe(first.claim.id);

    const count = await prisma.claim.count({ where: { idempotencyKey } });
    expect(count).toBe(1);
  });

  it("never returns another tenant's claim, even by direct ID lookup (defense in depth)", async () => {
    const { claim } = await createClaim(tenantA, baseInput, { source: "API" });

    await expect(getClaimForTenant(tenantB, claim.id)).rejects.toThrow(ForbiddenError);

    const ownTenantResult = await getClaimForTenant(tenantA, claim.id);
    expect(ownTenantResult.id).toBe(claim.id);
  });

  it("scopes claim listing strictly to the requesting tenant", async () => {
    await createClaim(tenantA, baseInput, { source: "API" });
    await createClaim(tenantB, baseInput, { source: "API" });

    const forA = await listClaims(tenantA, {});
    const forB = await listClaims(tenantB, {});

    expect(forA.items.every((c) => c.tenantId === tenantA)).toBe(true);
    expect(forB.items.every((c) => c.tenantId === tenantB)).toBe(true);
    expect(forA.items.some((c) => forB.items.map((x) => x.id).includes(c.id))).toBe(false);
  });

  it("rejects an invalid direct status transition even if attempted", async () => {
    const { claim } = await createClaim(tenantA, baseInput, { source: "API" });
    const { transitionClaimStatus } = await import("@/services/claim-service");
    await expect(transitionClaimStatus(tenantA, claim.id, "CLOSED", { actorUserId: null })).rejects.toThrow();
  });

  it("notifies active tenant staff when a new claim comes in (Notification Center must not be dead code)", async () => {
    const staffUser = await prisma.user.create({
      data: { email: `staff-${crypto.randomUUID()}@example.invalid`, passwordHash: "unused" },
    });
    await prisma.membership.create({
      data: { userId: staffUser.id, tenantId: tenantA, role: "CLAIMS_AGENT", status: "ACTIVE" },
    });

    const { claim } = await createClaim(tenantA, baseInput, { source: "API" });

    const notifications = await prisma.notification.findMany({ where: { tenantId: tenantA, userId: staffUser.id, claimId: claim.id } });
    expect(notifications.length).toBeGreaterThan(0);
    expect(notifications[0].type).toBe("CLAIM_CREATED");
    expect(notifications[0].title).toContain(claim.claimNumber);

    await prisma.notification.deleteMany({ where: { userId: staffUser.id } });
    await prisma.membership.deleteMany({ where: { userId: staffUser.id } });
    await prisma.user.delete({ where: { id: staffUser.id } });
  });
});
