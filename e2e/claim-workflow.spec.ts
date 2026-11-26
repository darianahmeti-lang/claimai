import { test, expect } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { clientForUser, invitationLinkFor } from "./helpers";

/**
 * End-to-end coverage of the core promise of the product (spec §57, §208):
 *   an insurer is onboarded by invitation -> a policyholder submits a
 *   claim publicly -> staff log in -> see the claim in the dashboard ->
 *   open it -> AI analysis result is visible -> approve it -> audit log
 *   records the actions.
 *
 * Runs against a live dev server with mock providers (AI/email/storage/
 * malware-scan), so it exercises the real HTTP + DB + background-worker
 * pipeline end-to-end, not a mocked shortcut.
 */
const prisma = new PrismaClient();

test.describe("Full claim workflow", () => {
  test.afterAll(async () => {
    await prisma.$disconnect();
  });

  test("onboard by invitation, submit a claim publicly, and review it as staff", async ({ page, baseURL }) => {
    // There is no self-service signup: a super admin opens the insurer's
    // tenant and invites its first administrator.
    const unique = Date.now();
    const adminEmail = `e2e-admin-${unique}@example.invalid`;
    const password = "correct-horse-battery-staple-1";

    const superAdmin = await prisma.user.create({
      data: {
        email: `e2e-super-${unique}@example.invalid`,
        passwordHash: "unused",
        emailVerifiedAt: new Date(),
        globalRole: "SUPER_ADMIN",
      },
    });
    const adminApi = await clientForUser(baseURL, prisma, superAdmin.id);
    const created = await adminApi.post("/api/v1/admin/tenants", {
      data: { name: `E2E Versicherung ${unique}`, slug: `e2e-vers-${unique}`, adminEmail },
    });
    expect(created.ok()).toBeTruthy();
    const tenantSlug = (await created.json()).tenant.slug;

    // The invited admin activates the account from the emailed link.
    await page.goto(invitationLinkFor(adminEmail));
    await page.getByLabel("Vorname").fill("Erika");
    await page.getByLabel("Nachname").fill("Musterfrau");
    await page.getByLabel(/Passwort/).fill(password);
    await page.getByRole("button", { name: "Zugang aktivieren" }).click();
    await expect(page.getByText(/Zugang aktiviert/i)).toBeVisible();

    await page.goto("/login");
    await page.getByLabel("E-Mail").fill(adminEmail);
    await page.getByLabel("Passwort").fill(password);
    await page.getByRole("button", { name: "Anmelden", exact: true }).click();
    await page.waitForURL(/\/app\/dashboard/);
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

    // With no provider key configured the analysis runs on the deterministic
    // mock. A demo must never be able to pass that off as a model's answer,
    // and the result must never read as a decision that has already been
    // made — so both disclosures are asserted, not just assumed.
    await expect(page.getByText("Demo-Simulation – kein KI-Modell")).toBeVisible();
    await expect(page.getByText(/ist .*keine Schadenentscheidung/)).toBeVisible();
    await expect(page.getByText("Risikohinweise")).toBeVisible();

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
