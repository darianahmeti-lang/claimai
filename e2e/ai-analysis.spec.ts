import { test, expect } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { clientForUser, onboardTenant } from "./helpers";
import { makeTextPdf } from "../src/ai/benchmark/pdf";

/**
 * Claim analysis v2 through the real pipeline: a staff member uploads an
 * invoice PDF, the worker scans and extracts it, the analysis runs (mock
 * provider), and the handler sees each extracted value with its source
 * passage and verification status, the rule findings, the policy note and
 * the draft — and can record a reasoned disagreement.
 *
 * The documents are synthetic; no real claim data is used.
 */
const prisma = new PrismaClient();

test.afterAll(async () => {
  await prisma.$disconnect();
});

test("a handler reviews a v2 analysis with sources, findings and a reasoned disagreement", async ({ page, baseURL }) => {
  const tenant = await onboardTenant(baseURL, prisma, "ai-v2");
  const api = await clientForUser(baseURL, prisma, tenant.adminUserId);

  const created = await api.post("/api/v1/claims", {
    data: {
      firstName: "Anna",
      lastName: "Beispiel",
      email: "anna.beispiel@example.invalid",
      claimType: "Haushalt",
      incidentDate: "2026-03-12",
      location: "Bahnhofstrasse 12, 8400 Winterthur",
      amountCents: 180000,
      description: "Wasserschaden in der Küche durch geplatzten Zulaufschlauch der Spülmaschine.",
    },
  });
  expect(created.ok()).toBeTruthy();
  const { claim } = await created.json();

  const invoice = makeTextPdf([
    "Sanitär Muster AG, Industriestrasse 4, 8400 Winterthur",
    "Rechnung Nr. 2026-118 vom 18.03.2026",
    "Schadenort: Bahnhofstrasse 12, 8400 Winterthur",
    "Ersatz Zulaufschlauch CHF 85.00",
    "Arbeit Monteur 2.5 h CHF 287.50",
    "Trocknungsgerät 5 Tage CHF 1'000.00",
    "MWST 8.1% CHF 30.20",
    "Total CHF 1'402.70",
  ]);
  const upload = await api.post(`/api/v1/claims/${claim.id}/documents`, {
    multipart: { files: { name: "rechnung-sanitaer.pdf", mimeType: "application/pdf", buffer: invoice } },
  });
  expect(upload.ok()).toBeTruthy();

  // The claim was analysed once on creation; once the invoice is scanned and
  // extracted, the handler starts the analysis again.
  await expect
    .poll(async () => (await prisma.document.findFirst({ where: { claimId: claim.id } }))?.processingStatus, { timeout: 30_000 })
    .toBe("COMPLETED");
  expect((await api.post(`/api/v1/claims/${claim.id}/analyze`)).ok()).toBeTruthy();
  await expect
    .poll(
      async () => {
        const run = await prisma.aIRun.findFirst({ where: { claimId: claim.id, status: "COMPLETED", promptVersion: "claim-analysis-v2.2", inputDocumentIds: { isEmpty: false } } });
        return run?.id ?? null;
      },
      { timeout: 30_000 },
    )
    .not.toBeNull();

  const domain = new URL(baseURL ?? "http://localhost:3000").hostname;
  const token = (await api.storageState()).cookies.find((c) => c.name === "claimai_session")!.value;
  await page.context().addCookies([{ name: "claimai_session", value: token, domain, path: "/" }]);
  await page.goto(`/app/claims/${claim.id}`);
  await page.getByRole("tab", { name: "AI-Analyse" }).click();

  await expect(page.getByText("AI-Vorschlag – menschliche Prüfung erforderlich")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("Demo-Simulation – kein KI-Modell")).toBeVisible();

  // Form says CHF 1'800, the invoice says CHF 1'402.70: a rule finding, and the recommendation is raised.
  await expect(page.getByTestId("ai-recommendation")).toContainText("Prüfung mit besonderem Augenmerk");
  await expect(page.getByRole("listitem").filter({ hasText: "Regelprüfung" }).filter({ hasText: /Gemeldet sind CHF 1800.00, belegt sind CHF 1402.70/ })).toBeVisible();

  // Each value with its passage and verification status.
  const amountRow = page.getByRole("row").filter({ hasText: "Geltend gemachter Betrag" });
  await expect(amountRow).toContainText("CHF 1800.00");
  await expect(amountRow).toContainText("Belegt");
  await expect(page.getByRole("row").filter({ hasText: "Trocknungsgerät 5 Tage" })).toContainText("CHF 1000.00");

  await expect(page.getByText("Keine Police mit dem Fall verknüpft. Die KI trifft keine Aussage zur Deckung.")).toBeVisible();
  await expect(page.getByText("Antwortentwurf an die meldende Person")).toBeVisible();

  // Disagreeing needs a reason, given inline.
  await page.getByRole("button", { name: "Abweichend einschätzen" }).click();
  await expect(page.getByRole("button", { name: "Abweichung speichern" })).toBeDisabled();
  await page.getByLabel("Begründung für die abweichende Einschätzung").fill("Rechnung deckt nur einen Teil; Offerte Küchenfront folgt.");
  await page.getByRole("button", { name: "Abweichung speichern" }).click();
  await expect(page.getByText(/Entscheidung gespeichert/)).toBeVisible();

  await page.screenshot({ path: "test-results/ai-analysis-panel.png", fullPage: true });

  // Single findings: one confirmed, one dismissed with a reason.
  const vatFinding = page.getByTestId("finding").filter({ hasText: "MWST 8.1 % auf CHF 1'372.50" });
  await vatFinding.getByRole("button", { name: /bestätigen/ }).click();
  await expect(vatFinding).toContainText("Bestätigt von Erika Musterfrau");
  const amountFinding = page.getByTestId("finding").filter({ hasText: "Gemeldet sind CHF 1800.00" });
  await amountFinding.getByRole("button", { name: /verwerfen/ }).click();
  await expect(amountFinding.getByRole("button", { name: "Verwerfen speichern" })).toBeDisabled();
  await amountFinding.getByLabel("Warum trifft der Befund nicht zu?").fill("Restbetrag folgt mit Offerte Küchenfront.");
  await amountFinding.getByRole("button", { name: "Verwerfen speichern" }).click();
  await expect(amountFinding).toContainText("Verworfen von Erika Musterfrau – «Restbetrag folgt mit Offerte Küchenfront.»");
  const run = await prisma.aIRun.findFirstOrThrow({ where: { claimId: claim.id, status: "COMPLETED" }, orderBy: { startedAt: "desc" } });
  expect(await prisma.findingReview.count({ where: { aiRunId: run.id } })).toBe(2);

  // Read-only roles cannot review.
  const viewer = await prisma.user.create({ data: { email: `viewer-${claim.id.slice(0, 8)}@example.invalid`, passwordHash: "unused", emailVerifiedAt: new Date() } });
  await prisma.membership.create({ data: { userId: viewer.id, tenantId: tenant.tenantId, role: "VIEWER", status: "ACTIVE", acceptedAt: new Date() } });
  const viewerApi = await clientForUser(baseURL, prisma, viewer.id);
  const refused = await viewerApi.post(`/api/v1/claims/${claim.id}/ai-runs/${run.id}/finding-reviews`, { data: { findingIndex: 0, decision: "CONFIRMED" } });
  expect(refused.status()).toBe(403);

  // Prüfqualität: the dismissal shows up per rule, with its reason.
  await page.goto("/app/pruefqualitaet");
  const amountRuleRow = page.getByTestId("rule-quality-row").filter({ hasText: "AMOUNT_MISMATCH" }).filter({ hasNotText: "VAT_" });
  await expect(amountRuleRow).toContainText("Restbetrag folgt mit Offerte Küchenfront.");
  await expect(page.getByTestId("rule-quality-row").filter({ hasText: "VAT_AMOUNT_MISMATCH" })).toBeVisible();
  await page.screenshot({ path: "test-results/review-quality.png", fullPage: true });
  await page.goBack();

  // The audit report: same results on one printable page, opening it is logged.
  await page.getByRole("link", { name: "Prüfbericht" }).click();
  await expect(page).toHaveURL(new RegExp(`/app/claims/${claim.id}/bericht$`));
  await expect(page.getByRole("heading", { name: `Schadenfall ${claim.claimNumber}` })).toBeVisible();
  await expect(page.getByText("keine Entscheidung", { exact: false })).toBeVisible();
  await expect(page.getByText("Prüfung mit besonderem Augenmerk")).toBeVisible();
  await expect(page.getByText(/Einschätzung der Sachbearbeitung: abweichend eingeschätzt/)).toBeVisible();
  await expect(page.getByText(/Gemeldet sind CHF 1800.00, belegt sind CHF 1402.70/)).toBeVisible();
  await expect(page.getByText(/1 bestätigt, 1 verworfen/)).toBeVisible();
  await expect(page.getByText("Von der Sachbearbeitung verworfen (Erika Musterfrau): «Restbetrag folgt mit Offerte Küchenfront.»")).toBeVisible();
  await expect(page.getByText("Von der Sachbearbeitung bestätigt (Erika Musterfrau)")).toBeVisible();
  await expect(page.getByText("rechnung-sanitaer.pdf").first()).toBeVisible();
  // No subtotal on the invoice: the lines add up to total minus VAT, so the VAT is recomputed on them.
  await expect(page.getByText(/MWST 8.1 % auf CHF 1.372.50 ergibt CHF 111.17, ausgewiesen sind CHF 30.20/).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Drucken / als PDF speichern" })).toBeVisible();
  const logged = await prisma.auditLog.findFirst({ where: { tenantId: tenant.tenantId, action: "DATA_EXPORTED", targetId: claim.id } });
  expect(logged?.metadata).toMatchObject({ kind: "CLAIM_REPORT" });
  await page.screenshot({ path: "test-results/claim-report.png", fullPage: true });

  // Printed, the app's navigation is not on the page.
  await page.emulateMedia({ media: "print" });
  await expect(page.getByRole("button", { name: "Drucken / als PDF speichern" })).toBeHidden();
  await expect(page.getByRole("link", { name: "Zurück zum Fall" })).toBeHidden();
  await page.emulateMedia({ media: "screen" });

  // Another insurer's staff cannot open it.
  const other = await onboardTenant(baseURL, prisma, "ai-v2-other");
  const otherApi = await clientForUser(baseURL, prisma, other.adminUserId);
  const otherToken = (await otherApi.storageState()).cookies.find((c) => c.name === "claimai_session")!.value;
  await page.context().clearCookies();
  await page.context().addCookies([{ name: "claimai_session", value: otherToken, domain, path: "/" }]);
  const foreign = await page.goto(`/app/claims/${claim.id}/bericht`);
  expect(foreign?.status()).toBe(404);
  // The other insurer's Prüfqualität shows none of this tenant's reviews.
  await page.goto("/app/pruefqualitaet");
  await expect(page.getByText("Noch keine bewerteten Befunde.", { exact: false })).toBeVisible();
  await expect(page.getByText("Restbetrag folgt mit Offerte Küchenfront.")).toHaveCount(0);

  // A viewer may not open Prüfqualität.
  const viewerToken = (await viewerApi.storageState()).cookies.find((c) => c.name === "claimai_session")!.value;
  await page.context().clearCookies();
  await page.context().addCookies([{ name: "claimai_session", value: viewerToken, domain, path: "/" }]);
  expect((await page.goto("/app/pruefqualitaet"))?.status()).toBe(404);
});
