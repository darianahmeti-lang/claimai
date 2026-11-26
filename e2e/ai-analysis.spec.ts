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
        const run = await prisma.aIRun.findFirst({ where: { claimId: claim.id, status: "COMPLETED", promptVersion: "claim-analysis-v2", inputDocumentIds: { isEmpty: false } } });
        return run?.id ?? null;
      },
      { timeout: 30_000 },
    )
    .not.toBeNull();

  const domain = new URL(baseURL ?? "http://localhost:3000").hostname;
  const token = (await api.storageState()).cookies.find((c) => c.name === "claimai_session")!.value;
  await page.context().addCookies([{ name: "claimai_session", value: token, domain, path: "/" }]);
  await page.goto(`/app/claims/${claim.id}`);
  await page.getByRole("button", { name: "AI-Analyse" }).click();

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
});
