import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { prisma } from "@/lib/prisma";
import { createClaim } from "@/services/claim-service";
import { handleClaimAnalyze } from "@/jobs/handlers/claim-analyze";
import { closeAllQueues } from "@/jobs/queue";
import { setInvoiceExtractionTiersForTests } from "@/ai/extraction";
import type { InvoiceExtractor } from "@/ai/extraction/tiered-extraction";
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
    await prisma.document.deleteMany({ where: { tenantId } });
    await prisma.claimStatusHistory.deleteMany({ where: { claim: { tenantId } } });
    await prisma.auditLog.deleteMany({ where: { tenantId } });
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
    expect(afterSecondRun.status).toBe("NEEDS_INFORMATION"); // still missing information
    expect(afterSecondRun.aiStatus).toBe("COMPLETED");
  });

  it("moves a claim waiting for information on to review once the missing details and documents are there", async () => {
    const { claim } = await createClaim(
      tenantId,
      { firstName: "Nach", lastName: "Reicher", email: `reanalyze-${crypto.randomUUID()}@example.invalid`, claimType: "Haushalt", incidentDate: "2026-03-01T00:00:00.000Z", description: "Wasserschaden Küche." },
      { source: "API" },
    );
    await handleClaimAnalyze({ claimId: claim.id, tenantId });
    expect((await prisma.claim.findUniqueOrThrow({ where: { id: claim.id } })).status).toBe("NEEDS_INFORMATION");

    // The claimant supplies place, amount and the invoice.
    const text = ["Sanitär Beispiel AG, 8400 Winterthur", "Rechnung Nr. 2026-77 vom 05.03.2026", "Schadenort: Bahnhofstrasse 1, 8400 Winterthur", "Arbeit Sanitärmonteur 2 h à CHF 115.00 CHF 230.00", "Zwischensumme CHF 230.00", "MWST 8.1% CHF 18.63", "Total CHF 248.63"].join("\n");
    await prisma.claim.update({ where: { id: claim.id }, data: { location: "Bahnhofstrasse 1, 8400 Winterthur", amountCents: 24863 } });
    await prisma.document.create({
      data: { tenantId, claimId: claim.id, storageKey: `test/${crypto.randomUUID()}`, originalFilename: "rechnung.pdf", sanitizedFilename: "rechnung.pdf", mimeType: "application/pdf", size: text.length, checksumSha256: crypto.randomUUID(), scanStatus: "CLEAN", processingStatus: "COMPLETED", extractedText: text },
    });
    await handleClaimAnalyze({ claimId: claim.id, tenantId });
    const after = await prisma.claim.findUniqueOrThrow({ where: { id: claim.id } });
    expect(after.status).toBe("AI_REVIEW");
    const history = await prisma.claimStatusHistory.findMany({ where: { claimId: claim.id }, orderBy: { createdAt: "asc" }, select: { toStatus: true } });
    expect(history.map((h) => h.toStatus).slice(-3)).toEqual(["NEEDS_INFORMATION", "PROCESSING", "AI_REVIEW"]);
  });
});

describe("handleClaimAnalyze (integration): v2 analysis", () => {
  const tenants: string[] = [];

  async function tenantWithClaim(label: string, checksum: string) {
    const tenant = await prisma.tenant.create({ data: { name: `AI v2 ${label}`, slug: `ai-v2-${label}-${crypto.randomUUID()}` } });
    tenants.push(tenant.id);
    const { claim } = await createClaim(
      tenant.id,
      {
        firstName: "Test",
        lastName: "User",
        email: `ai-v2-${crypto.randomUUID()}@example.invalid`,
        claimType: "Haushalt",
        incidentDate: "2026-03-12T00:00:00.000Z",
        location: "Bahnhofstrasse 12, 8400 Winterthur",
        amountCents: 140270,
        description: "Wasserschaden in der Küche.",
      },
      { source: "API" },
    );
    await prisma.document.create({
      data: {
        tenantId: tenant.id,
        claimId: claim.id,
        storageKey: `test/${crypto.randomUUID()}`,
        originalFilename: "rechnung.pdf",
        sanitizedFilename: "rechnung.pdf",
        mimeType: "application/pdf",
        size: 100,
        checksumSha256: checksum,
        scanStatus: "CLEAN",
        processingStatus: "COMPLETED",
        extractedText: "Sanitär Muster AG\nRechnung vom 18.03.2026\nTotal CHF 1'402.70",
      },
    });
    return { tenantId: tenant.id, claim };
  }

  afterAll(async () => {
    for (const id of tenants) {
      await prisma.aIRun.deleteMany({ where: { tenantId: id } });
      await prisma.auditLog.deleteMany({ where: { tenantId: id } });
      await prisma.document.deleteMany({ where: { tenantId: id } });
      await prisma.claim.deleteMany({ where: { tenantId: id } });
      await prisma.customer.deleteMany({ where: { tenantId: id } });
      await prisma.policy.deleteMany({ where: { tenantId: id } });
      await prisma.tenant.deleteMany({ where: { id } });
    }
  });

  it("stores a verified v2 analysis, usage and a content-free audit entry", async () => {
    const { tenantId, claim } = await tenantWithClaim("a", crypto.randomUUID());
    await handleClaimAnalyze({ claimId: claim.id, tenantId });

    const run = await prisma.aIRun.findFirstOrThrow({ where: { claimId: claim.id } });
    expect(run.promptVersion).toBe("claim-analysis-v2.2");
    const output = run.output as { schemaVersion: number; extraction: { claimedAmount: { verification: string } }; recommendation: { action: string } };
    expect(output.schemaVersion).toBe(2);
    expect(output.extraction.claimedAmount.verification).toBe("VERIFIED");
    expect(run.usage).toMatchObject({ attempts: 1 });

    const audit = await prisma.auditLog.findFirstOrThrow({ where: { tenantId, action: "AI_ANALYSIS_COMPLETED", targetId: claim.id } });
    expect(audit.metadata).toMatchObject({ aiRunId: run.id, promptVersion: "claim-analysis-v2.2", recommendation: output.recommendation.action });
    expect(JSON.stringify(audit.metadata)).not.toContain("Wasserschaden");
  });

  it("reads invoices with the tiered extraction and records model, fallback reason and cost", async () => {
    const { tenantId, claim } = await tenantWithClaim("tiered", crypto.randomUUID());
    const fake = (model: string): InvoiceExtractor & { calls: number } => ({
      model,
      calls: 0,
      async extract(input) {
        this.calls++;
        // The invoice states a total but no positions: the low-cost model's answer is not trusted as it is.
        const documents = input.documents.map((d) => ({
          documentId: d.documentId,
          documentType: "INVOICE" as const,
          documentDate: "2026-03-18",
          invoice: { number: "", netTotal: "", vatRate: "", vatAmount: "", grossTotal: "1402.70" },
        }));
        return { output: { lineItems: [], documents }, usage: { inputTokens: 1000, outputTokens: 200 }, latencyMs: 5, attempts: 1 };
      },
    });
    const haiku = fake("claude-haiku-5-5");
    const sonnet = fake("claude-sonnet-5-5");
    setInvoiceExtractionTiersForTests({ primary: haiku, fallback: sonnet });
    try {
      await handleClaimAnalyze({ claimId: claim.id, tenantId });
    } finally {
      setInvoiceExtractionTiersForTests(undefined);
    }
    expect([haiku.calls, sonnet.calls]).toEqual([1, 1]);
    const run = await prisma.aIRun.findFirstOrThrow({ where: { claimId: claim.id } });
    expect(run.status).toBe("COMPLETED");
    const usage = run.usage as { invoiceExtraction: { documents: number; usedModel: string; fallbackReasons: string[]; calls: { model: string }[]; costUsd: number } };
    expect(usage.invoiceExtraction).toMatchObject({ documents: 1, usedModel: "claude-sonnet-5-5" });
    expect(usage.invoiceExtraction.fallbackReasons).toContain("no_positions");
    expect(usage.invoiceExtraction.calls.map((c) => c.model)).toEqual(["claude-haiku-5-5", "claude-sonnet-5-5"]);
    expect(usage.invoiceExtraction.costUsd).toBeCloseTo((1000 * 0.1 + 200 * 0.5 + 1000 * 2 + 200 * 10) / 1e6);
    const output = run.output as { documents: { documentType: string; invoice: { grossTotal: string } }[] };
    expect(output.documents[0]).toMatchObject({ documentType: "INVOICE", invoice: { grossTotal: "1402.70" } });
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { tenantId, action: "AI_ANALYSIS_COMPLETED", targetId: claim.id } });
    expect(audit.metadata).toMatchObject({ invoiceExtractionModel: "claude-sonnet-5-5" });
  });

  it("detects a document reused in another claim of the same tenant — but never across tenants", async () => {
    const checksum = crypto.randomUUID();
    const first = await tenantWithClaim("b", checksum);
    // Same content in a different tenant: must not be visible.
    const other = await tenantWithClaim("c", checksum);
    await handleClaimAnalyze({ claimId: other.claim.id, tenantId: other.tenantId });
    const isolated = await prisma.aIRun.findFirstOrThrow({ where: { claimId: other.claim.id } });
    const codes = (o: unknown) => (o as { findings: { code: string | null }[] }).findings.map((f) => f.code);
    expect(codes(isolated.output)).not.toContain("DUPLICATE_DOCUMENT_OTHER_CLAIM");

    // Same content again in the first tenant: flagged and referred to a specialist.
    const { claim: second } = await createClaim(
      first.tenantId,
      {
        firstName: "Test",
        lastName: "User",
        email: `ai-v2-${crypto.randomUUID()}@example.invalid`,
        claimType: "Haushalt",
        incidentDate: "2026-03-12T00:00:00.000Z",
        location: "8400 Winterthur",
        amountCents: 140270,
        description: "Wasserschaden.",
      },
      { source: "API" },
    );
    const original = await prisma.document.findFirstOrThrow({ where: { claimId: first.claim.id } });
    await prisma.document.create({
      data: { ...original, id: undefined, claimId: second.id, storageKey: `test/${crypto.randomUUID()}`, uploadedAt: undefined, updatedAt: undefined },
    });
    await handleClaimAnalyze({ claimId: second.id, tenantId: first.tenantId });
    const flagged = await prisma.aIRun.findFirstOrThrow({ where: { claimId: second.id } });
    expect(codes(flagged.output)).toContain("DUPLICATE_DOCUMENT_OTHER_CLAIM");
    expect((flagged.output as { recommendation: { action: string } }).recommendation.action).toBe("REFER_TO_SPECIALIST");
  });
});
