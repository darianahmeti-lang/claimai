import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import type { Worker } from "bullmq";

// Own queues for this file: the workers started below must not pick up jobs
// that other test files (running in parallel on the same Redis) enqueue.
vi.hoisted(() => {
  process.env.QUEUE_PREFIX = `demo-test-${process.pid}`;
});

import { prisma } from "@/lib/prisma";
import { config } from "@/lib/config";
import { startWorkers } from "@/jobs/worker-entry";
import * as queues from "@/jobs/queue";
import { runDemoScenario, demoRefusal, demoCase, DEMO_CASES, DEMO_TENANT_SLUG, type DemoSummary } from "@/demo/scenario";

/**
 * The demo scenario runs through the real pipeline (workers in this process,
 * mock AI) and leaves exactly what docs/sales/DEMO.md describes. It never
 * lets the AI decide: every decision and status change is by a person.
 * Synthetic data only; the demo tenant is removed afterwards.
 */
describe("Demo scenario (integration)", () => {
  let workers: Worker[] = [];
  let summary: DemoSummary;
  let tenantId: string;

  async function removeDemoTenant() {
    const t = await prisma.tenant.findUnique({ where: { slug: DEMO_TENANT_SLUG } });
    if (!t) return;
    await prisma.auditLog.deleteMany({ where: { tenantId: t.id } });
    await prisma.emailEvent.deleteMany({ where: { tenantId: t.id } });
    await prisma.notification.deleteMany({ where: { tenantId: t.id } });
    await prisma.claim.deleteMany({ where: { tenantId: t.id } });
    await prisma.policy.deleteMany({ where: { tenantId: t.id } });
    await prisma.customer.deleteMany({ where: { tenantId: t.id } });
    const members = await prisma.membership.findMany({ where: { tenantId: t.id }, select: { userId: true } });
    await prisma.membership.deleteMany({ where: { tenantId: t.id } });
    await prisma.tenant.delete({ where: { id: t.id } });
    await prisma.session.deleteMany({ where: { userId: { in: members.map((m) => m.userId) } } });
    await prisma.user.deleteMany({ where: { id: { in: members.map((m) => m.userId) }, memberships: { none: {} } } });
  }

  beforeAll(async () => {
    await removeDemoTenant();
    workers = startWorkers();
    summary = await runDemoScenario({ password: "Demo-Passwort-nur-fuer-Tests-1!", timeoutMs: 60_000 });
    tenantId = (await prisma.tenant.findUniqueOrThrow({ where: { slug: DEMO_TENANT_SLUG } })).id;
  }, 120_000);

  afterAll(async () => {
    await Promise.all(workers.map((w) => w.close()));
    await removeDemoTenant();
    const own = [queues.documentScanQueue, queues.documentExtractQueue, queues.claimAnalyzeQueue, queues.emailSendQueue, queues.webhookDeliverQueue, queues.exportGenerateQueue, queues.retentionCleanupQueue];
    await Promise.all(own.map((q) => q.obliterate({ force: true })));
    await queues.closeAllQueues();
    await prisma.$disconnect();
  });

  it("uses its own job queues", () => {
    expect(config.QUEUE_PREFIX).toMatch(/^demo-test-/);
    expect(queues.claimAnalyzeQueue.opts.prefix).toBe(config.QUEUE_PREFIX);
  });

  it("refuses in production, where real data is allowed, and with a real AI provider", () => {
    const ok = { APP_ENV: "development", PRODUCTION_DATA_ALLOWED: false, AI_PROVIDER: "mock" };
    expect(demoRefusal(ok)).toBeNull();
    expect(demoRefusal({ ...ok, APP_ENV: "production" })).toMatch(/Produktion/);
    expect(demoRefusal({ ...ok, PRODUCTION_DATA_ALLOWED: true })).toMatch(/echte Daten/);
    expect(demoRefusal({ ...ok, AI_PROVIDER: "openai" })).toMatch(/KI-Anbieter/);
  });

  it("creates one analysed claim per demo case, from the synthetic generator", async () => {
    expect(summary.created).toBe(true);
    expect(summary.claims).toHaveLength(DEMO_CASES.length);
    expect(summary.claims.every((c) => c.aiAction !== null)).toBe(true);
    const customers = await prisma.customer.findMany({ where: { tenantId } });
    expect(customers.every((c) => c.email.endsWith("@example.invalid"))).toBe(true);
    for (const spec of DEMO_CASES) expect(demoCase(spec.variant).lang).toBe("de");
  });

  it("shows what each case is meant to show", () => {
    const [clean, missing, mismatch, injection, outside] = summary.claims;
    expect(clean).toMatchObject({ status: "APPROVED", humanDecision: "ACCEPTED" });
    expect(missing.status).toBe("NEEDS_INFORMATION");
    expect(missing.aiAction).toBe("REQUEST_MORE_INFORMATION");
    expect(mismatch.findings).toContain("AMOUNT_MISMATCH");
    expect(mismatch.humanDecision).toBe("OVERRIDDEN");
    expect(injection.findings).toContain("PROMPT_INJECTION");
    expect(outside.findings).toContain("OUTSIDE_POLICY_PERIOD");
    // Left open for the live demo: a person decides.
    expect(injection.humanDecision).toBe("PENDING");
    expect(outside.humanDecision).toBe("PENDING");
  });

  it("asks the claimant through a link, with the question visible to them", async () => {
    const request = await prisma.claimantRequest.findFirstOrThrow({ where: { tenantId, claimId: summary.claims[1].id } });
    const message = await prisma.message.findFirstOrThrow({ where: { tenantId, id: request.messageId! } });
    expect(message.visibility).toBe("CUSTOMER");
    expect(message.body).toContain("Schadenort");
  });

  it("never lets the AI decide: every decision and final status is by a named person", async () => {
    const decided = await prisma.aIRun.findMany({ where: { tenantId, humanDecision: { in: ["ACCEPTED", "OVERRIDDEN"] } } });
    expect(decided).toHaveLength(2);
    expect(decided.every((r) => r.humanReviewerId !== null && r.decidedAt !== null)).toBe(true);
    const finalStatuses = await prisma.claimStatusHistory.findMany({ where: { claim: { tenantId }, toStatus: { in: ["APPROVED", "REJECTED", "PAID"] } } });
    expect(finalStatuses.length).toBeGreaterThan(0);
    expect(finalStatuses.every((h) => h.changedById !== null)).toBe(true);
  });

  it("completes an interrupted run: missing human steps are done again, nothing is entered twice", async () => {
    const [, missing, mismatch] = summary.claims;
    await prisma.claimantRequest.deleteMany({ where: { tenantId, claimId: missing.id } });
    await prisma.aIRun.updateMany({ where: { tenantId, claimId: mismatch.id }, data: { humanDecision: "PENDING", humanReviewerId: null, overrideReason: null, decidedAt: null } });
    const before = await prisma.claim.count({ where: { tenantId } });
    const again = await runDemoScenario({ timeoutMs: 30_000 });
    expect(again.created).toBe(false);
    expect(await prisma.claim.count({ where: { tenantId } })).toBe(before);
    expect(await prisma.claimantRequest.count({ where: { tenantId, claimId: missing.id } })).toBe(1);
    expect(again.claims.map((c) => c.id)).toEqual(summary.claims.map((c) => c.id));
    expect(again.claims[2].humanDecision).toBe("OVERRIDDEN");
  });

  it("never gives a role to an account under a demo address that it did not create", async () => {
    const agent = await prisma.user.findUniqueOrThrow({ where: { email: "demo.sachbearbeitung@example.invalid" } });
    const other = await prisma.tenant.create({ data: { name: "Fremder Mandant (Test)", slug: `demo-fremd-${process.pid}` } });
    await prisma.membership.create({ data: { userId: agent.id, tenantId: other.id, role: "VIEWER", status: "ACTIVE" } });
    try {
      await expect(runDemoScenario()).rejects.toThrow(/besteht bereits ausserhalb/);
    } finally {
      await prisma.membership.deleteMany({ where: { tenantId: other.id } });
      await prisma.tenant.delete({ where: { id: other.id } });
    }
  });

  it("is idempotent: a second run reports the scenario and creates nothing", async () => {
    const before = await prisma.claim.count({ where: { tenantId } });
    const again = await runDemoScenario();
    expect(again.created).toBe(false);
    expect(again.credentials.every((c) => c.password === null)).toBe(true);
    expect(await prisma.claim.count({ where: { tenantId } })).toBe(before);
  });
});
