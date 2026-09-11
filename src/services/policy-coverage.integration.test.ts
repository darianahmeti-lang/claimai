import { describe, it, expect, beforeAll, afterAll } from "vitest";
import crypto from "node:crypto";
import { prisma } from "@/lib/prisma";
import { createClaim, getClaimForTenant } from "@/services/claim-service";
import { closeAllQueues } from "@/jobs/queue";

/**
 * Coverage checking end to end: a claim reported outside its policy's
 * period must be accepted and merely flagged, never refused. Recording the
 * claim is what an insurer has to be able to do; whether it is covered is
 * the decision that follows.
 */
describe("Policy coverage on a claim (integration)", () => {
  const suffix = crypto.randomUUID().slice(0, 8);
  let tenantId: string;

  const claimInput = (policyNumber: string, incidentDate: string) => ({
    firstName: "Deckung",
    lastName: "Test",
    email: `coverage-${crypto.randomUUID()}@example.invalid`,
    claimType: "Fahrzeug",
    incidentDate,
    description: "Schadenfall zur Prüfung der Deckungsperiode.",
    policyNumber,
  });

  beforeAll(async () => {
    const tenant = await prisma.tenant.create({ data: { name: `Coverage ${suffix}`, slug: `coverage-${suffix}` } });
    tenantId = tenant.id;
  });

  afterAll(async () => {
    await prisma.auditLog.deleteMany({ where: { tenantId } });
    await prisma.claim.deleteMany({ where: { tenantId } });
    await prisma.policy.deleteMany({ where: { tenantId } });
    await prisma.customer.deleteMany({ where: { tenantId } });
    await prisma.tenant.deleteMany({ where: { id: tenantId } });
    await closeAllQueues();
    await prisma.$disconnect();
  });

  it("accepts a claim outside the coverage period and flags it instead of refusing it", async () => {
    const policyNumber = `POL-OUT-${suffix}`;
    const { claim } = await createClaim(tenantId, claimInput(policyNumber, "2026-06-15T00:00:00.000Z"), { source: "API" });

    // The insurer maintains the real coverage period afterwards.
    await prisma.policy.update({
      where: { tenantId_policyNumber: { tenantId, policyNumber } },
      data: { validFrom: new Date("2026-07-01T00:00:00Z"), validUntil: new Date("2027-06-30T00:00:00Z") },
    });

    const detail = await getClaimForTenant(tenantId, claim.id);
    expect(detail.coverage.verdict).toBe("BEFORE_START");
    expect(detail.coverage.warning).toBe(true);

    // Crucially: the claim exists and is in normal handling, not rejected.
    expect(detail.status).toBe("RECEIVED");
  });

  it("reports a claim inside the period as covered", async () => {
    const policyNumber = `POL-IN-${suffix}`;
    const { claim } = await createClaim(tenantId, claimInput(policyNumber, "2026-08-15T00:00:00.000Z"), { source: "API" });
    await prisma.policy.update({
      where: { tenantId_policyNumber: { tenantId, policyNumber } },
      data: { validFrom: new Date("2026-01-01T00:00:00Z"), validUntil: new Date("2026-12-31T00:00:00Z") },
    });

    const detail = await getClaimForTenant(tenantId, claim.id);
    expect(detail.coverage.verdict).toBe("COVERED");
    expect(detail.coverage.warning).toBe(false);
  });

  it("stays silent for the auto-created policies that have no period recorded", async () => {
    const { claim } = await createClaim(tenantId, claimInput(`POL-BARE-${suffix}`, "2026-05-01T00:00:00.000Z"), {
      source: "API",
    });
    const detail = await getClaimForTenant(tenantId, claim.id);
    expect(detail.coverage.verdict).toBe("UNKNOWN");
    expect(detail.coverage.warning).toBe(false);
  });

  it("makes no coverage statement for a claim without a policy number", async () => {
    const { claim } = await createClaim(
      tenantId,
      {
        firstName: "Ohne",
        lastName: "Police",
        email: `nopolicy-${crypto.randomUUID()}@example.invalid`,
        claimType: "Reise",
        incidentDate: "2026-05-01T00:00:00.000Z",
        description: "Schadenfall ohne Policennummer.",
      },
      { source: "API" },
    );
    const detail = await getClaimForTenant(tenantId, claim.id);
    expect(detail.coverage.verdict).toBe("UNKNOWN");
  });

  it("flags a lapsed policy even when the date fits", async () => {
    const policyNumber = `POL-LAPSED-${suffix}`;
    const { claim } = await createClaim(tenantId, claimInput(policyNumber, "2026-08-15T00:00:00.000Z"), { source: "API" });
    await prisma.policy.update({
      where: { tenantId_policyNumber: { tenantId, policyNumber } },
      data: { validFrom: new Date("2026-01-01T00:00:00Z"), validUntil: new Date("2026-12-31T00:00:00Z"), status: "LAPSED" },
    });

    const detail = await getClaimForTenant(tenantId, claim.id);
    expect(detail.coverage.verdict).toBe("POLICY_NOT_ACTIVE");
    expect(detail.coverage.warning).toBe(true);
  });

  it("does not overwrite a maintained coverage period when a later claim reuses the policy", async () => {
    const policyNumber = `POL-KEEP-${suffix}`;
    await createClaim(tenantId, claimInput(policyNumber, "2026-08-01T00:00:00.000Z"), { source: "API" });
    await prisma.policy.update({
      where: { tenantId_policyNumber: { tenantId, policyNumber } },
      data: { validFrom: new Date("2026-01-01T00:00:00Z"), validUntil: new Date("2026-12-31T00:00:00Z") },
    });

    const { claim: second } = await createClaim(tenantId, claimInput(policyNumber, "2026-09-01T00:00:00.000Z"), {
      source: "API",
    });

    const detail = await getClaimForTenant(tenantId, second.id);
    expect(detail.coverage.verdict).toBe("COVERED");
    const policy = await prisma.policy.findUniqueOrThrow({ where: { tenantId_policyNumber: { tenantId, policyNumber } } });
    expect(policy.validFrom).not.toBeNull();
  });
});
