import crypto from "node:crypto";
import { test, expect } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { clientForUser } from "./helpers";
import { makeTextPdf, renderTextImage } from "../src/ai/benchmark/pdf";

/**
 * The whole invoice audit as a claims handler uses it, through the real
 * pipeline (upload → malware scan → text and QR code reading → analysis with
 * the demo simulation → invoice engine → review → report):
 *
 * A quote and the final invoice are uploaded in the UI. The invoice prints
 * the craftsman's QR-IBAN, but its Swiss QR Code pays an ordinary account —
 * the pattern of a diverted payment. ClaimAI must read the QR code from the
 * PDF, compare it with the print, recompute the invoice, compare it with the
 * quote, refer the claim, let the handler confirm and dismiss findings, and
 * put it all in the report. The same invoice, photographed and submitted for
 * a second claim, must be recognised by its QR code alone.
 *
 * All documents are synthetic.
 */
const prisma = new PrismaClient();

test.afterAll(async () => {
  await prisma.$disconnect();
});

const quote = [
  "Sanitär Muster AG, 8400 Winterthur",
  "MWST-Nr. CHE-123.456.788 MWST",
  "Offerte Nr. 2026-120 vom 05.03.2026",
  "Ersatz Zulaufschlauch 1 Stk à CHF 85.00 CHF 85.00",
  "Arbeit Sanitärmonteur 2 h à CHF 115.00 CHF 230.00",
  "Zwischensumme CHF 315.00",
  "MWST 8.1% CHF 25.52",
  "Total CHF 340.52",
];
const invoice = [
  "Sanitär Muster AG, 8400 Winterthur",
  "MWST-Nr. CHE-123.456.788 MWST",
  "Rechnung Nr. 2026-311 vom 18.03.2026",
  "Ersatz Zulaufschlauch 1 Stk à CHF 85.00 CHF 85.00",
  "Arbeit Sanitärmonteur 3 h à CHF 115.00 CHF 345.00",
  "Bautrockner Miete 5 Tag à CHF 90.00 CHF 450.00",
  "Zwischensumme CHF 880.00",
  "MWST 8.1% CHF 71.28",
  "Total CHF 951.28",
  "IBAN CH44 3199 9123 0008 8901 2",
];
// Same amount, invoice number and UID as printed — but another account.
const diverted = [
  "SPC", "0200", "1", "CH9300762011623852957", "S", "Sanitär Muster AG", "", "", "8400", "Winterthur", "CH",
  "", "", "", "", "", "", "", "951.28", "CHF", "", "", "", "", "", "", "", "NON", "", "", "EPD",
  "//S1/10/2026-311/11/260318/30/123456788/32/8.1:880.00",
].join("\r\n");

async function newClaim(api: Awaited<ReturnType<typeof clientForUser>>, amountCents: number) {
  const res = await api.post("/api/v1/claims", {
    data: {
      firstName: "Lena",
      lastName: "Beispiel",
      email: `lena.${Date.now()}@example.invalid`,
      claimType: "Haushalt",
      incidentDate: "2026-03-01",
      location: "Bahnhofstrasse 12, 8400 Winterthur",
      amountCents,
      description: "Wasserschaden Küche, Reparatur durch Sanitär Muster AG.",
    },
  });
  expect(res.ok()).toBeTruthy();
  return (await res.json()).claim as { id: string; claimNumber: string };
}

async function analysed(claimId: string, documents: number) {
  await expect
    .poll(async () => (await prisma.document.findMany({ where: { claimId } })).filter((d) => d.processingStatus === "COMPLETED").length, { timeout: 45_000 })
    .toBe(documents);
}

test("an invoice with a diverted QR payment is caught end to end, reviewed and reported", async ({ page, baseURL }) => {
  test.setTimeout(180_000);
  // Tenant and handler created directly (the invitation flow has its own specs
  // and a per-IP limit the suite must stay within).
  const unique = crypto.randomUUID().slice(0, 8);
  const tenant = await prisma.tenant.create({ data: { name: `Versicherung Flow ${unique}`, slug: `invoice-flow-${unique}` } });
  const handler = await prisma.user.create({
    data: { email: `handler-${unique}@example.invalid`, passwordHash: "unused", emailVerifiedAt: new Date(), firstName: "Erika", lastName: "Musterfrau" },
  });
  await prisma.membership.create({ data: { userId: handler.id, tenantId: tenant.id, role: "CLAIMS_AGENT", status: "ACTIVE", acceptedAt: new Date() } });
  const api = await clientForUser(baseURL, prisma, handler.id);
  const domain = new URL(baseURL ?? "http://localhost:3000").hostname;
  const token = (await api.storageState()).cookies.find((c) => c.name === "claimai_session")!.value;
  await page.context().addCookies([{ name: "claimai_session", value: token, domain, path: "/" }]);

  // 1. The handler uploads quote and invoice in the UI.
  const claim = await newClaim(api, 95128);
  await page.goto(`/app/claims/${claim.id}`);
  await page.getByRole("tab", { name: "Dokumente" }).click();
  await page.locator('input[type="file"]').setInputFiles([
    { name: "offerte-sanitaer.pdf", mimeType: "application/pdf", buffer: makeTextPdf(quote) },
    { name: "rechnung-sanitaer.pdf", mimeType: "application/pdf", buffer: makeTextPdf(invoice, { qrPayload: diverted }) },
  ]);
  await page.getByRole("button", { name: "Hochladen", exact: true }).click();
  await analysed(claim.id, 2);

  // 2. The QR code was read from the PDF at upload, without AI.
  const stored = await prisma.document.findFirstOrThrow({ where: { claimId: claim.id, originalFilename: "rechnung-sanitaer.pdf" } });
  expect(stored.qrBillPayload?.split("\n")[3]).toBe("CH9300762011623852957");

  // 3. Analysis with both documents.
  expect((await api.post(`/api/v1/claims/${claim.id}/analyze`)).ok()).toBeTruthy();
  await expect
    .poll(async () => (await prisma.aIRun.findFirst({ where: { claimId: claim.id, status: "COMPLETED", inputDocumentIds: { has: stored.id } } }))?.id ?? null, { timeout: 45_000 })
    .not.toBeNull();

  await page.reload();
  await page.getByRole("tab", { name: "AI-Analyse" }).click();
  await expect(page.getByTestId("ai-recommendation")).toContainText("An Fachstelle übergeben", { timeout: 15_000 });

  // Recomputed invoice, QR code against the print, quote against invoice.
  await expect(page.getByTestId("qr-bill")).toContainText("Konto CH9300762011623852957 · Betrag CHF 951.28");
  await expect(page.getByTestId("qr-bill")).toContainText("abgeglichen mit gedruckter Rechnung: Betrag, Konto, Rechnungsnummer, UID, Datum, MWST");
  const qrFinding = page.getByTestId("finding").filter({ hasText: "Das Konto im QR-Code (CH9300762011623852957) ist nicht das auf der Rechnung gedruckte" });
  await expect(qrFinding).toContainText("IBAN CH44 3199 9123 0008 8901 2");
  await expect(page.getByText(/3 von 3 Positionen nachgerechnet/)).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: "Bautrockner Miete" }).first()).toContainText("neu in Rechnung");
  const exceeded = page.getByTestId("finding").filter({ hasText: "Mehrkosten über 10 %" });
  await expect(exceeded).toBeVisible();

  // 4. The handler confirms the diverted payment and dismisses the quote deviation with a reason.
  await qrFinding.getByRole("button", { name: /bestätigen/ }).click();
  await expect(qrFinding).toContainText("Bestätigt von");
  await exceeded.getByRole("button", { name: /verwerfen/ }).click();
  await exceeded.getByLabel("Warum trifft der Befund nicht zu?").fill("Mehraufwand Trocknung telefonisch vorab bewilligt.");
  await exceeded.getByRole("button", { name: "Verwerfen speichern" }).click();
  await expect(exceeded).toContainText("Verworfen von");

  // 5. The report carries all of it.
  await page.getByRole("link", { name: "Prüfbericht" }).click();
  await expect(page.getByRole("heading", { name: `Schadenfall ${claim.claimNumber}` })).toBeVisible();
  await expect(page.getByText(/QR-Code: Konto CH9300762011623852957/)).toBeVisible();
  await expect(page.getByText("Von der Sachbearbeitung bestätigt", { exact: false }).first()).toBeVisible();
  await expect(page.getByText("Mehraufwand Trocknung telefonisch vorab bewilligt.", { exact: false })).toBeVisible();
  await expect(page.getByText(/Offerte CHF 315.00 → Rechnung CHF 880.00/)).toBeVisible();
  await page.screenshot({ path: "test-results/invoice-flow-report.png", fullPage: true });

  // 6. The same invoice photographed for a second claim: no text layer, found by its QR code.
  const second = await newClaim(api, 95128);
  const photo = await renderTextImage(invoice, { qrPayload: diverted, rotate: 3, width: 1600, height: 2260 });
  const upload = await api.post(`/api/v1/claims/${second.id}/documents`, {
    multipart: { files: { name: "IMG_2041.jpg", mimeType: "image/jpeg", buffer: photo.data } },
  });
  expect(upload.ok()).toBeTruthy();
  await analysed(second.id, 1);
  expect((await api.post(`/api/v1/claims/${second.id}/analyze`)).ok()).toBeTruthy();
  await expect
    .poll(
      async () => {
        const run = await prisma.aIRun.findFirst({ where: { claimId: second.id, status: "COMPLETED", inputDocumentIds: { isEmpty: false } }, orderBy: { startedAt: "desc" } });
        const findings = (run?.output as { findings?: { code: string | null; description: string }[] } | null)?.findings ?? [];
        return findings.find((f) => f.code === "DUPLICATE_INVOICE_OTHER_CLAIM")?.description ?? null;
      },
      { timeout: 45_000 },
    )
    .toContain(claim.claimNumber);
});
