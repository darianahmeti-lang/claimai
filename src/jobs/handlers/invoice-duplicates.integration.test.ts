import { describe, it, expect, beforeAll, afterAll } from "vitest";
import crypto from "node:crypto";
import { prisma } from "@/lib/prisma";
import { createClaim } from "@/services/claim-service";
import { handleClaimAnalyze } from "@/jobs/handlers/claim-analyze";
import { closeAllQueues } from "@/jobs/queue";
import { isClaimAnalysisV2 } from "@/ai/analysis/schema";
import { handleDocumentExtract } from "@/jobs/handlers/document-extract";
import { getStorageProvider } from "@/storage";
import { renderTextImage } from "@/ai/benchmark/pdf";

/**
 * The same invoice submitted to a second claim is found by its issuer and
 * number — also when the file differs (re-scanned, renamed) — but only
 * within the tenant, never from a deleted claim, and a claim never matches
 * itself. Synthetic data only.
 */
const invoiceText = (extra = "") =>
  ["Sanitär Beispiel AG, 8400 Winterthur", "MWST-Nr. CHE-123.456.788 MWST", "Rechnung Nr. 2026-4711 vom 01.04.2026", `Arbeit Sanitärmonteur 2 h à CHF 115.00 CHF 230.00${extra}`, "Zwischensumme CHF 230.00", "MWST 8.1% CHF 18.63", "Total CHF 248.63", "IBAN CH93 0076 2011 6238 5295 7"].join("\n");

describe("duplicate invoices across claims (integration)", () => {
  const suffix = crypto.randomUUID().slice(0, 8);
  let tenantA: string;
  let tenantB: string;

  async function claimWithInvoice(tenantId: string, text: string, filename = "rechnung.pdf") {
    const { claim } = await createClaim(
      tenantId,
      { firstName: "Test", lastName: "Person", email: `dup-${crypto.randomUUID()}@example.invalid`, claimType: "Haushalt", incidentDate: "2026-03-28T00:00:00.000Z", location: "Bahnhofstrasse 1, 8400 Winterthur", amountCents: 24863, description: "Wasserschaden (synthetisch)." },
      { source: "API" },
    );
    await prisma.document.create({
      data: { tenantId, claimId: claim.id, storageKey: `test/${crypto.randomUUID()}`, originalFilename: filename, sanitizedFilename: filename, mimeType: "application/pdf", size: text.length, checksumSha256: crypto.createHash("sha256").update(text + crypto.randomUUID()).digest("hex"), scanStatus: "CLEAN", processingStatus: "COMPLETED", extractedText: text },
    });
    await handleClaimAnalyze({ claimId: claim.id, tenantId });
    return claim;
  }

  async function latest(claimId: string) {
    const run = await prisma.aIRun.findFirstOrThrow({ where: { claimId }, orderBy: { startedAt: "desc" } });
    if (!isClaimAnalysisV2(run.output)) throw new Error("no v2 output");
    return run.output;
  }

  beforeAll(async () => {
    tenantA = (await prisma.tenant.create({ data: { name: `Dup A ${suffix}`, slug: `dup-a-${suffix}` } })).id;
    tenantB = (await prisma.tenant.create({ data: { name: `Dup B ${suffix}`, slug: `dup-b-${suffix}` } })).id;
  });

  afterAll(async () => {
    for (const tenantId of [tenantA, tenantB]) {
      await prisma.invoiceFingerprint.deleteMany({ where: { tenantId } });
      await prisma.aIRun.deleteMany({ where: { tenantId } });
      await prisma.document.deleteMany({ where: { tenantId } });
      await prisma.claimStatusHistory.deleteMany({ where: { claim: { tenantId } } });
      await prisma.auditLog.deleteMany({ where: { tenantId } });
      await prisma.notification.deleteMany({ where: { tenantId } });
      await prisma.claim.deleteMany({ where: { tenantId } });
      await prisma.customer.deleteMany({ where: { tenantId } });
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
    }
    await closeAllQueues();
    await prisma.$disconnect();
  });

  it("finds the same invoice in another claim of the tenant, even as a different file, and refers it", async () => {
    const first = await claimWithInvoice(tenantA, invoiceText());
    expect((await latest(first.id)).findings.map((f) => f.code)).not.toContain("DUPLICATE_INVOICE_OTHER_CLAIM");
    expect(await prisma.invoiceFingerprint.count({ where: { tenantId: tenantA, claimId: first.id } })).toBe(2);

    // Same invoice, re-exported: different bytes and file name.
    const second = await claimWithInvoice(tenantA, invoiceText(" "), "scan_rechnung_neu.pdf");
    const analysis = await latest(second.id);
    const dup = analysis.findings.find((f) => f.code === "DUPLICATE_INVOICE_OTHER_CLAIM");
    expect(dup?.severity).toBe("HIGH");
    expect(dup?.description).toContain(first.claimNumber);
    expect(analysis.recommendation.action).toBe("REFER_TO_SPECIALIST");
  });

  it("reads the QR code of an uploaded photo and finds the same invoice photographed again for another claim", async () => {
    const qr = ["SPC", "0200", "1", "CH4431999123000889012", "S", "Maler Beispiel GmbH", "", "", "8001", "Zürich", "CH", "", "", "", "", "", "", "", "1250.40", "CHF", "", "", "", "", "", "", "", "QRR", "210000000003139471430009017", "", "EPD"].join("\n");
    const photoClaim = async (rotate: number) => {
      const { claim } = await createClaim(
        tenantA,
        { firstName: "Foto", lastName: "Person", email: `dup-${crypto.randomUUID()}@example.invalid`, claimType: "Haushalt", incidentDate: "2026-03-28T00:00:00.000Z", location: "Seefeldstrasse 1, 8008 Zürich", amountCents: 125040, description: "Malerarbeiten (synthetisch)." },
        { source: "API" },
      );
      // A photo of a paper invoice: no text layer, only the QR code identifies it.
      const photo = await renderTextImage(["Maler Beispiel GmbH", "Rechnung"], { qrPayload: qr, rotate, width: 1600, height: 2200 });
      const storageKey = `test/${crypto.randomUUID()}`;
      await getStorageProvider().putObject({ key: storageKey, body: photo.data, contentType: "image/jpeg" });
      const doc = await prisma.document.create({
        data: { tenantId: tenantA, claimId: claim.id, storageKey, originalFilename: "foto.jpg", sanitizedFilename: "foto.jpg", mimeType: "image/jpeg", size: photo.data.length, checksumSha256: crypto.createHash("sha256").update(photo.data).digest("hex"), scanStatus: "CLEAN", processingStatus: "PENDING" },
      });
      await handleDocumentExtract({ documentId: doc.id, tenantId: tenantA });
      const stored = await prisma.document.findUniqueOrThrow({ where: { id: doc.id } });
      expect(stored.processingStatus).toBe("COMPLETED");
      expect(stored.qrBillPayload).toBe(qr);
      await handleClaimAnalyze({ claimId: claim.id, tenantId: tenantA });
      return claim;
    };
    const first = await photoClaim(2);
    expect(await prisma.invoiceFingerprint.count({ where: { tenantId: tenantA, claimId: first.id, key: "REF:210000000003139471430009017" } })).toBe(1);
    const second = await photoClaim(-3);
    const dup = (await latest(second.id)).findings.find((f) => f.code === "DUPLICATE_INVOICE_OTHER_CLAIM");
    expect(dup?.description).toContain(first.claimNumber);
    expect(dup?.description).toContain("gleiche Zahlungsreferenz");
  }, 60_000);

  it("never matches an invoice of another tenant", async () => {
    const other = await claimWithInvoice(tenantB, invoiceText());
    expect((await latest(other.id)).findings.map((f) => f.code)).not.toContain("DUPLICATE_INVOICE_OTHER_CLAIM");
  });

  it("does not match a claim with itself when it is analysed again", async () => {
    const claim = await prisma.claim.findFirstOrThrow({ where: { tenantId: tenantB } });
    await handleClaimAnalyze({ claimId: claim.id, tenantId: tenantB });
    expect((await latest(claim.id)).findings.map((f) => f.code)).not.toContain("DUPLICATE_INVOICE_OTHER_CLAIM");
    expect(await prisma.invoiceFingerprint.count({ where: { tenantId: tenantB, claimId: claim.id } })).toBe(2);
  });

  it("ignores invoices of deleted claims", async () => {
    await prisma.claim.updateMany({ where: { tenantId: tenantA }, data: { deletedAt: new Date() } });
    const third = await claimWithInvoice(tenantA, invoiceText("  "));
    expect((await latest(third.id)).findings.map((f) => f.code)).not.toContain("DUPLICATE_INVOICE_OTHER_CLAIM");
  });
});
