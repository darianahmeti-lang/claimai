import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { prisma } from "@/lib/prisma";
import { createClaim } from "@/services/claim-service";
import { handleClaimAnalyze } from "@/jobs/handlers/claim-analyze";
import { closeAllQueues } from "@/jobs/queue";
import crypto from "node:crypto";

/**
 * Regression test for a real bug found during manual runtime verification:
 * re-triggering AI analysis on a claim that already completed one analysis
 * pass (e.g. via the "AI-Analyse erneut starten" action) crashed with
 * "Cannot transition claim from X to X" whenever the AI's recommendation
 * matched the claim's current status. Worse, because the AIRun row had
 * already been marked COMPLETED before the failing transition call threw,
 * the thrown error was caught by the outer handler and overwrote that same
 * AIRun back to FAILED — silently discarding a perfectly valid AI result.
 */
describe("handleClaimAnalyze (integration): re-running analysis", () => {
  let tenantId: string;

  beforeAll(async () => {
    const tenant = await prisma.tenant.create({ data: { name: "Reanalyze Test Tenant", slug: `reanalyze-${crypto.randomUUID()}` } });
    tenantId = tenant.id;
  });

  afterAll(async () => {
    await prisma.aIRun.deleteMany({ where: { tenantId } });
    await prisma.claim.deleteMany({ where: { tenantId } });
    await prisma.customer.deleteMany({ where: { tenantId } });
    await prisma.tenant.deleteMany({ where: { id: tenantId } });
    await closeAllQueues();
    await prisma.$disconnect();
  });

  it("does not corrupt a successful AIRun when re-run lands on the same status", async () => {
    // No location/amount/documents -> the mock provider recommends
    // REQUEST_MORE_INFORMATION both times, so the claim settles on
    // NEEDS_INFORMATION on the first run and the second run's "next
    // status" is the same NEEDS_INFORMATION -- previously an invalid
    // self-transition that crashed the handler.
    const { claim } = await createClaim(
      tenantId,
      {
        firstName: "Test",
        lastName: "User",
        email: `reanalyze-${crypto.randomUUID()}@example.invalid`,
        claimType: "Fahrzeug",
        incidentDate: new Date().toISOString(),
        description: "Ein Testschaden ohne weitere Angaben.",
      },
      { source: "API" },
    );

    await handleClaimAnalyze({ claimId: claim.id, tenantId });

    const afterFirstRun = await prisma.claim.findUniqueOrThrow({ where: { id: claim.id } });
    expect(afterFirstRun.status).toBe("NEEDS_INFORMATION");
    const firstRun = await prisma.aIRun.findFirstOrThrow({ where: { claimId: claim.id }, orderBy: { startedAt: "desc" } });
    expect(firstRun.status).toBe("COMPLETED");

    // Re-run analysis on the same claim, now already at NEEDS_INFORMATION.
    await expect(handleClaimAnalyze({ claimId: claim.id, tenantId })).resolves.not.toThrow();

    const secondRun = await prisma.aIRun.findFirstOrThrow({ where: { claimId: claim.id }, orderBy: { startedAt: "desc" } });
    expect(secondRun.id).not.toBe(firstRun.id);
    expect(secondRun.status).toBe("COMPLETED"); // must not be miscategorized as FAILED
    expect(secondRun.output).not.toBeNull();

    const afterSecondRun = await prisma.claim.findUniqueOrThrow({ where: { id: claim.id } });
    expect(afterSecondRun.status).toBe("NEEDS_INFORMATION"); // unchanged, not corrupted
    expect(afterSecondRun.aiStatus).toBe("COMPLETED");
  });
});
