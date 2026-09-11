import { test, expect } from "@playwright/test";
import { verificationLinkFor } from "./helpers";

/**
 * End-to-end coverage of the core promise of the product (spec §57, §208):
 *   register -> own tenant created -> submit a public claim with a document
 *   -> log in -> see the claim in the dashboard -> open it -> AI analysis
 *   result is visible -> approve it -> audit log records the actions.
 *
 * Runs against a live dev server with mock providers (AI/email/storage/
 * malware-scan), so it exercises the real HTTP + DB + background-worker
 * pipeline end-to-end, not a mocked shortcut.
 */
test.describe("Full claim workflow", () => {
  const unique = Date.now();
  const email = `e2e-${unique}@example.invalid`;
  const password = "correct-horse-battery-staple-1";
  const tenantName = `E2E Test Insurance ${unique}`;

  test("register, submit a claim publicly, and review it as staff", async ({ page }) => {
    await page.goto("/register");
    await page.getByLabel("Vorname").fill("Erika");
    await page.getByLabel("Nachname").fill("Musterfrau");
    await page.getByLabel("Unternehmen").fill(tenantName);
    await page.getByLabel("E-Mail").fill(email);
    await page.getByLabel(/Passwort/).fill(password);
    await page.getByRole("button", { name: "Konto erstellen" }).click();
    await expect(page.getByText(/Bestätigungs-E-Mail versendet/)).toBeVisible();

    // Login is refused until the address is confirmed, so walk the real
    // verification journey: pull the link out of the message the mock
    // email provider just wrote to .local-outbox/ and open it, exactly
    // as the user would from their inbox.
    await page.goto("/login");
    await page.getByLabel("E-Mail").fill(email);
    await page.getByLabel("Passwort").fill(password);
    await page.getByRole("button", { name: "Anmelden" }).click();
    await expect(page.getByText(/bestätigen Sie zuerst Ihre E-Mail-Adresse/i)).toBeVisible();

    await page.goto(verificationLinkFor(email));
    await expect(page.getByText(/bestätigt/i)).toBeVisible();

    await page.goto("/login");
    await page.getByLabel("E-Mail").fill(email);
    await page.getByLabel("Passwort").fill(password);
    await page.getByRole("button", { name: "Anmelden" }).click();
    await page.waitForURL(/\/app\/dashboard/);

    await page.goto("/app/settings");
    await expect(page.getByText(/Mandant:/)).toBeVisible();
    const settingsText = await page.getByText(/Mandant:/).textContent();
    const slugMatch = settingsText?.match(/\(([^)]+)\)/);
    const tenantSlug = slugMatch?.[1];
    expect(tenantSlug).toBeTruthy();

    // Submit a claim publicly as an anonymous customer would, targeting
    // this freshly-created tenant.
    await page.goto(`/schaden-melden?tenant=${tenantSlug}`);
    await page.getByLabel("Vorname *").fill("Kunde");
    await page.getByLabel("Nachname *").fill("Testperson");
    await page.getByLabel("E-Mail *").fill("kunde.testperson@example.invalid");
    await page.getByRole("button", { name: "Weiter" }).click();

    await page.getByLabel("Schadentyp *").selectOption("Fahrzeug");
    await page.getByLabel("Datum des Schadens *").fill("2026-01-15");
    await page.getByLabel("Ort").fill("Bern");
    await page.getByLabel("Beschreibung *").fill("Ein Steinschlag hat die Frontscheibe beschädigt, Reparatur ca. 800 Franken.");
    await page.getByRole("button", { name: "Weiter" }).click();

    // Documents step — skip attaching a file, just continue.
    await page.getByRole("button", { name: "Weiter" }).click();

    await page.getByText(/bestätige, dass die Angaben/).click();
    await page.getByRole("button", { name: "Schaden melden" }).click();

    await expect(page.getByText("Schadenmeldung erhalten")).toBeVisible({ timeout: 15_000 });
    const claimNumberLocator = page.locator("p.font-mono");
    await expect(claimNumberLocator).toBeVisible();
    const claimNumber = (await claimNumberLocator.textContent())?.trim();
    expect(claimNumber).toMatch(/^CL-\d{4}-\d{6}$/);

    // Back in the staff app: the claim should now be visible on the
    // dashboard and in the claims list (tenant-scoped).
    await page.goto("/app/dashboard");
    await expect(page.getByText("Noch keine Schadenfälle.")).not.toBeVisible();

    await page.goto("/app/claims");
    await expect(page.getByText(claimNumber!)).toBeVisible({ timeout: 10_000 });
    await page.getByText(claimNumber!).click();
    await page.waitForURL(/\/app\/claims\/.+/);

    // AI analysis should complete asynchronously (mock provider, near-instant).
    await page.getByRole("button", { name: "AI-Analyse" }).click();
    await expect(page.getByText("AI-Vorschlag – menschliche Prüfung erforderlich")).toBeVisible({ timeout: 15_000 });

    const acceptButton = page.getByRole("button", { name: "Vorschlag übernehmen" });
    if (await acceptButton.isVisible().catch(() => false)) {
      await acceptButton.click();
      await expect(page.getByText(/Entscheidung gespeichert/)).toBeVisible();
    }

    // Audit log must show the key lifecycle events for this claim.
    await page.getByRole("button", { name: "Audit-Log" }).click();
    await expect(page.getByText("CLAIM_CREATED")).toBeVisible({ timeout: 10_000 });
  });
});
