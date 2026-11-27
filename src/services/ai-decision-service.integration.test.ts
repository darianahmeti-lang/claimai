import { describe, it, expect, beforeAll, afterAll } from "vitest";
import crypto from "node:crypto";
import { prisma } from "@/lib/prisma";
import { recordAiDecision } from "@/services/ai-decision-service";
import { closeAllQueues } from "@/jobs/queue";

/**
 * The human decision on an AI analysis: only within the caller's tenant,
 * only on a completed run, only once, and a disagreement needs a reason.
 * Recording it never changes the claim's status. Synthetic records only.
 */
describe("Human decision on an AI analysis (integration)", () => {
  const suffix = crypto.randomUUID().slice(0, 8);
  let tenantA: string, tenantB: string, userA: string, claimA: string;

  async function run(status: "COMPLETED" | "RUNNING" = "COMPLETED") {
    return prisma.aIRun.create({ data: { tenantId: tenantA, claimId: claimA, provider: "mock", model: "mock", promptVersion: "claim-analysis-v2", status, humanDecision: "PENDING" } });
  }

  beforeAll(async () => {
    tenantA = (await prisma.tenant.create({ data: { name: `Decision A ${suffix}`, slug: `dec-a-${suffix}` } })).id;
    tenantB = (await prisma.tenant.create({ data: { name: `Decision B ${suffix}`, slug: `dec-b-${suffix}` } })).id;
    userA = (await prisma.user.create({ data: { email: `dec-${suffix}@example.invalid`, passwordHash: "unused" } })).id;
    const customer = await prisma.customer.create({ data: { tenantId: tenantA, firstName: "Dora", lastName: "Entscheid", email: `dec-c-${suffix}@example.invalid` } });
    claimA = (await prisma.claim.create({
      data: { tenantId: tenantA, customerId: customer.id, claimNumber: `DEC-${suffix}`, claimType: "Hausrat", incidentDate: new Date("2026-01-01"), description: "Synthetisch.", status: "AI_REVIEW" },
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

  it("records an accepted suggestion with the person and time, audits it, and leaves the claim's status alone", async () => {
    const r = await run();
    const updated = await recordAiDecision(tenantA, claimA, r.id, userA, { decision: "ACCEPTED" });
    expect(updated).toMatchObject({ humanDecision: "ACCEPTED", humanReviewerId: userA });
    expect(updated.decidedAt).not.toBeNull();
    expect(await prisma.auditLog.count({ where: { tenantId: tenantA, action: "AI_DECISION_APPROVED", targetId: r.id, actorUserId: userA } })).toBe(1);
    expect((await prisma.claim.findUniqueOrThrow({ where: { id: claimA } })).status).toBe("AI_REVIEW");
  });

  it("refuses a disagreement without a reason", async () => {
    const r = await run();
    await expect(recordAiDecision(tenantA, claimA, r.id, userA, { decision: "OVERRIDDEN" })).rejects.toMatchObject({ status: 400, code: "REASON_REQUIRED" });
  });

  it("refuses a second decision on the same analysis", async () => {
    const r = await run();
    await recordAiDecision(tenantA, claimA, r.id, userA, { decision: "OVERRIDDEN", overrideReason: "Beleg widerspricht (synthetisch)." });
    await expect(recordAiDecision(tenantA, claimA, r.id, userA, { decision: "ACCEPTED" })).rejects.toMatchObject({ status: 409, code: "AI_DECISION_EXISTS" });
  });

  it("lets only one of two simultaneous decisions through", async () => {
    const r = await run();
    const results = await Promise.allSettled([
      recordAiDecision(tenantA, claimA, r.id, userA, { decision: "ACCEPTED" }),
      recordAiDecision(tenantA, claimA, r.id, userA, { decision: "OVERRIDDEN", overrideReason: "Gleichzeitig (synthetisch)." }),
    ]);
    expect(results.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((x) => x.status === "rejected")).toHaveLength(1);
    const audits = await prisma.auditLog.count({ where: { tenantId: tenantA, targetId: r.id, action: { in: ["AI_DECISION_APPROVED", "AI_DECISION_OVERRIDDEN"] } } });
    expect(audits).toBe(1);
  });

  it("refuses a decision on an analysis that has not completed", async () => {
    const r = await run("RUNNING");
    await expect(recordAiDecision(tenantA, claimA, r.id, userA, { decision: "ACCEPTED" })).rejects.toMatchObject({ status: 409, code: "AI_RUN_NOT_COMPLETED" });
  });

  it("does not reach an analysis of another tenant", async () => {
    const r = await run();
    await expect(recordAiDecision(tenantB, claimA, r.id, userA, { decision: "ACCEPTED" })).rejects.toMatchObject({ status: 404, code: "AI_RUN_NOT_FOUND" });
    expect((await prisma.aIRun.findUniqueOrThrow({ where: { id: r.id } })).humanDecision).toBe("PENDING");
  });
});
