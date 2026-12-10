import { describe, it, expect, beforeAll, afterAll } from "vitest";
import crypto from "node:crypto";
import { prisma } from "@/lib/prisma";
import { reviewFinding } from "@/services/finding-review-service";
import { closeAllQueues } from "@/jobs/queue";

/**
 * A handler confirms or dismisses single findings of an analysis run: only
 * within the caller's tenant, only on a completed run and an existing
 * finding; dismissing needs a reason; a changed verdict replaces the old one
 * and both are audited. The run's output and the claim stay untouched.
 * Synthetic records only.
 */
describe("Reviewing single findings (integration)", () => {
  const suffix = crypto.randomUUID().slice(0, 8);
  let tenantA: string, tenantB: string, userA: string, claimA: string;
  const output = {
    schemaVersion: 2,
    findings: [
      { kind: "INCONSISTENCY", code: "VAT_AMOUNT_MISMATCH", description: "MWST stimmt nicht.", severity: "MEDIUM", evidence: [], source: "RULES", verification: "VERIFIED" },
      { kind: "ANOMALY", description: "Hinweis des Modells.", severity: "LOW", evidence: [], source: "MODEL", verification: "VERIFIED" },
    ],
  };

  async function run(status: "COMPLETED" | "RUNNING" = "COMPLETED", tenantId = tenantA) {
    return prisma.aIRun.create({ data: { tenantId, claimId: claimA, provider: "mock", model: "mock", promptVersion: "claim-analysis-v2.2", status, output } });
  }

  beforeAll(async () => {
    tenantA = (await prisma.tenant.create({ data: { name: `Review A ${suffix}`, slug: `rev-a-${suffix}` } })).id;
    tenantB = (await prisma.tenant.create({ data: { name: `Review B ${suffix}`, slug: `rev-b-${suffix}` } })).id;
    userA = (await prisma.user.create({ data: { email: `rev-${suffix}@example.invalid`, passwordHash: "unused" } })).id;
    const customer = await prisma.customer.create({ data: { tenantId: tenantA, firstName: "Rita", lastName: "Prüfung", email: `rev-c-${suffix}@example.invalid` } });
    claimA = (await prisma.claim.create({
      data: { tenantId: tenantA, customerId: customer.id, claimNumber: `REV-${suffix}`, claimType: "Haushalt", incidentDate: new Date("2026-01-01"), description: "Synthetisch.", status: "AI_REVIEW" },
    })).id;
  });

  afterAll(async () => {
    await prisma.auditLog.deleteMany({ where: { tenantId: { in: [tenantA, tenantB] } } });
    await prisma.claim.deleteMany({ where: { tenantId: tenantA } });
    await prisma.customer.deleteMany({ where: { tenantId: tenantA } });
    await prisma.user.delete({ where: { id: userA } });
    await prisma.tenant.deleteMany({ where: { id: { in: [tenantA, tenantB] } } });
    await closeAllQueues();
    await prisma.$disconnect();
  });

  it("confirms a finding, keeps its rule code and audits it without touching the run or the claim", async () => {
    const r = await run();
    const review = await reviewFinding(tenantA, claimA, r.id, userA, { findingIndex: 0, decision: "CONFIRMED" });
    expect(review).toMatchObject({ tenantId: tenantA, claimId: claimA, aiRunId: r.id, findingIndex: 0, code: "VAT_AMOUNT_MISMATCH", decision: "CONFIRMED", reason: null, reviewerId: userA });
    const log = await prisma.auditLog.findFirst({ where: { tenantId: tenantA, action: "AI_FINDING_REVIEWED", targetId: r.id } });
    expect(log?.metadata).toMatchObject({ claimId: claimA, findingIndex: 0, code: "VAT_AMOUNT_MISMATCH", decision: "CONFIRMED" });
    const after = await prisma.aIRun.findUniqueOrThrow({ where: { id: r.id } });
    expect(after.output).toEqual(output);
    expect(after.humanDecision).toBeNull();
    expect((await prisma.claim.findUniqueOrThrow({ where: { id: claimA } })).status).toBe("AI_REVIEW");
  });

  it("needs a reason to dismiss, and a changed verdict replaces the earlier one", async () => {
    const r = await run();
    await expect(reviewFinding(tenantA, claimA, r.id, userA, { findingIndex: 1, decision: "DISMISSED" })).rejects.toMatchObject({ status: 400, code: "REASON_REQUIRED" });
    await expect(reviewFinding(tenantA, claimA, r.id, userA, { findingIndex: 1, decision: "DISMISSED", reason: "   " })).rejects.toMatchObject({ status: 400 });
    await reviewFinding(tenantA, claimA, r.id, userA, { findingIndex: 1, decision: "CONFIRMED" });
    const changed = await reviewFinding(tenantA, claimA, r.id, userA, { findingIndex: 1, decision: "DISMISSED", reason: " Gemäss Telefonat geklärt. " });
    expect(changed).toMatchObject({ decision: "DISMISSED", reason: "Gemäss Telefonat geklärt.", code: null });
    expect(await prisma.findingReview.count({ where: { aiRunId: r.id } })).toBe(1);
    expect(await prisma.auditLog.count({ where: { tenantId: tenantA, action: "AI_FINDING_REVIEWED", targetId: r.id } })).toBe(2);
  });

  it("refuses another tenant, an unfinished run, a missing finding and a deleted claim", async () => {
    const r = await run();
    await expect(reviewFinding(tenantB, claimA, r.id, userA, { findingIndex: 0, decision: "CONFIRMED" })).rejects.toMatchObject({ status: 404, code: "AI_RUN_NOT_FOUND" });
    const running = await run("RUNNING");
    await expect(reviewFinding(tenantA, claimA, running.id, userA, { findingIndex: 0, decision: "CONFIRMED" })).rejects.toMatchObject({ status: 409 });
    await expect(reviewFinding(tenantA, claimA, r.id, userA, { findingIndex: 2, decision: "CONFIRMED" })).rejects.toMatchObject({ status: 404, code: "FINDING_NOT_FOUND" });
    await prisma.claim.update({ where: { id: claimA }, data: { deletedAt: new Date() } });
    try {
      await expect(reviewFinding(tenantA, claimA, r.id, userA, { findingIndex: 0, decision: "CONFIRMED" })).rejects.toMatchObject({ status: 404 });
    } finally {
      await prisma.claim.update({ where: { id: claimA }, data: { deletedAt: null } });
    }
    expect(await prisma.findingReview.count({ where: { tenantId: tenantB } })).toBe(0);
  });
});
