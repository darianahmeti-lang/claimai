import { test, expect, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import crypto from "node:crypto";
import { clientForUser } from "./helpers";

/**
 * Phase 4: the app is usable on a phone and by keyboard and screen reader,
 * the claims list can be filtered and paged, and no internal codes reach
 * the screen. Own synthetic tenant; nothing seeded is touched.
 */
const prisma = new PrismaClient();
const suffix = crypto.randomUUID().slice(0, 8);
const created = { tenants: [] as string[], users: [] as string[] };
let tenantId: string;
let manager: string, viewer: string;
let firstClaimId: string;

async function member(role: "MANAGER" | "VIEWER", label: string) {
  const u = await prisma.user.create({
    data: { email: `e2e-ui-${label}-${suffix}@example.invalid`, passwordHash: "unused", emailVerifiedAt: new Date(), firstName: label === "manager" ? "Mira" : "Vito" },
  });
  created.users.push(u.id);
  await prisma.membership.create({ data: { userId: u.id, tenantId, role, status: "ACTIVE" } });
  return u.id;
}

async function signIn(page: Page, baseURL: string | undefined, userId: string) {
  const api = await clientForUser(baseURL, prisma, userId);
  const token = (await api.storageState()).cookies.find((c) => c.name === "claimai_session")!.value;
  await page.context().addCookies([{ name: "claimai_session", value: token, domain: new URL(baseURL!).hostname, path: "/" }]);
}

test.beforeAll(async () => {
  tenantId = (await prisma.tenant.create({ data: { name: `UI-Versicherung ${suffix}`, slug: `e2e-ui-${suffix}` } })).id;
  created.tenants.push(tenantId);
  manager = await member("MANAGER", "manager");
  viewer = await member("VIEWER", "viewer");
  const customer = await prisma.customer.create({ data: { tenantId, firstName: "Petra", lastName: "Paging", email: `e2e-ui-c-${suffix}@example.invalid` } });
  // 27 claims: one more page than the 25 per page; 3 urgent, the rest normal;
  // claim types alternate so the type filter has something to separate.
  for (let i = 0; i < 27; i++) {
    const c = await prisma.claim.create({
      data: {
        tenantId,
        customerId: customer.id,
        claimNumber: `E2E-UI-${suffix}-${String(i).padStart(2, "0")}`,
        claimType: i % 2 === 0 ? "Hausrat" : "Reise",
        priority: i < 3 ? "URGENT" : "MEDIUM",
        incidentDate: new Date("2026-08-01"),
        description: "Synthetischer Fall für die Oberflächentests.",
        status: "MANUAL_REVIEW",
        createdAt: new Date(Date.now() - (27 - i) * 60_000),
      },
    });
    if (i === 0) firstClaimId = c.id;
  }
  await prisma.rule.create({
    data: { tenantId, name: `Grosse Schäden ${suffix}`, definition: { condition: { field: "amountCents", op: "gt", value: 1_000_000 }, actions: [{ type: "SET_PRIORITY", value: "HIGH" }] } },
  });
});

test.afterAll(async () => {
  await prisma.rule.deleteMany({ where: { tenantId: { in: created.tenants } } });
  await prisma.auditLog.deleteMany({ where: { tenantId: { in: created.tenants } } });
  await prisma.claim.deleteMany({ where: { tenantId: { in: created.tenants } } });
  await prisma.customer.deleteMany({ where: { tenantId: { in: created.tenants } } });
  await prisma.session.deleteMany({ where: { userId: { in: created.users } } });
  await prisma.membership.deleteMany({ where: { userId: { in: created.users } } });
  await prisma.user.deleteMany({ where: { id: { in: created.users } } });
  await prisma.tenant.deleteMany({ where: { id: { in: created.tenants } } });
  await prisma.$disconnect();
});

const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("the menu opens, marks the current page, navigates and closes with Escape", async ({ page, baseURL }) => {
    await signIn(page, baseURL, manager);
    await page.goto("/app/claims");
    await page.getByRole("button", { name: "Menü öffnen" }).click();
    const menu = page.getByRole("dialog", { name: "Navigation" });
    await expect(menu).toBeVisible();
    await expect(menu.getByRole("link", { name: "Fälle" })).toHaveAttribute("aria-current", "page");
    await expect(menu.getByText("Rolle: Manager:in")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(page.getByRole("button", { name: "Menü öffnen" })).toBeFocused();

    await page.getByRole("button", { name: "Menü öffnen" }).click();
    await menu.getByRole("link", { name: "Dashboard" }).click();
    await expect(page).toHaveURL(/\/app\/dashboard$/);
    await expect(menu).toBeHidden();
  });

  test("no page is wider than the screen", async ({ page, baseURL }) => {
    await signIn(page, baseURL, manager);
    for (const url of ["/app/dashboard", "/app/claims", `/app/claims/${firstClaimId}`, "/app/settings/rules"]) {
      await page.goto(url);
      expect(await overflow(page), url).toBe(0);
    }
  });
});

test("the claims list pages through all claims", async ({ page, baseURL }) => {
  await signIn(page, baseURL, manager);
  await page.goto("/app/claims");
  await expect(page.getByText("27 Fälle · Seite 1 von 2")).toBeVisible();
  await expect(page.locator("tbody tr")).toHaveCount(25);
  await page.getByRole("link", { name: "Weiter" }).click();
  await expect(page).toHaveURL(/page=2/);
  await expect(page.locator("tbody tr")).toHaveCount(2);
  await expect(page.getByText(`E2E-UI-${suffix}-00`)).toBeVisible(); // oldest last
  await page.getByRole("link", { name: "Zurück" }).click();
  await expect(page.locator("tbody tr")).toHaveCount(25);
});

test("filters by priority and claim type, in German, and keeps them while paging", async ({ page, baseURL }) => {
  await signIn(page, baseURL, manager);
  await page.goto("/app/claims");
  await page.getByLabel("Priorität").selectOption({ label: "Dringend" });
  await page.getByRole("button", { name: "Filtern" }).click();
  await expect(page.locator("tbody tr")).toHaveCount(3);
  await expect(page.locator("tbody").getByText("Dringend")).toHaveCount(3);
  await expect(page.getByText("URGENT")).toHaveCount(0);

  await page.goto("/app/claims?claimType=Reise");
  await expect(page.getByText("13 Fälle")).toBeVisible();

  // A search that matches all 27 keeps itself on the next page.
  await page.goto(`/app/claims?search=E2E-UI-${suffix}`);
  await page.getByRole("link", { name: "Weiter" }).click();
  await expect(page).toHaveURL(new RegExp(`search=E2E-UI-${suffix}.*page=2`));
  await expect(page.locator("tbody tr")).toHaveCount(2);

  await page.goto("/app/claims?priority=URGENT&claimType=Sonstiges");
  await expect(page.getByText("Keine Fälle für diese Filter.")).toBeVisible();
  await page.getByRole("link", { name: "Alle Fälle anzeigen" }).click();
  await expect(page.getByText("27 Fälle · Seite 1 von 2")).toBeVisible();
});

test("unknown filter values in the address are ignored instead of failing the page", async ({ page, baseURL }) => {
  await signIn(page, baseURL, manager);
  const res = await page.goto("/app/claims?status=GIBT_ES_NICHT&priority=x&claimType=y&page=-3");
  expect(res!.status()).toBe(200);
  await expect(page.getByText("27 Fälle · Seite 1 von 2")).toBeVisible();
});

test("read-only staff get no button to record a claim", async ({ page, baseURL }) => {
  await signIn(page, baseURL, viewer);
  await page.goto("/app/claims");
  await expect(page.getByRole("heading", { name: "Fälle" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Fall erfassen" })).toHaveCount(0);
  await expect(page.locator("aside").getByText("Rolle: Nur lesen")).toBeVisible();
});

test("the claim tabs work with the keyboard", async ({ page, baseURL }) => {
  await signIn(page, baseURL, manager);
  await page.goto(`/app/claims/${firstClaimId}`);
  const overview = page.getByRole("tab", { name: "Übersicht" });
  await expect(overview).toHaveAttribute("aria-selected", "true");
  await overview.focus();
  await page.keyboard.press("ArrowRight");
  const documents = page.getByRole("tab", { name: "Dokumente" });
  await expect(documents).toHaveAttribute("aria-selected", "true");
  await expect(documents).toBeFocused();
  await page.keyboard.press("End");
  await expect(page.getByRole("tab", { name: "Audit-Log" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tabpanel")).toBeVisible();
  // Codes from the database are shown in German.
  await page.keyboard.press("Home");
  await expect(page.getByText("Nicht gestartet")).toBeVisible();
  await expect(page.getByText("NOT_STARTED")).toHaveCount(0);
});

test("an unknown claim shows 'not found' inside the app, with navigation", async ({ page, baseURL }) => {
  await signIn(page, baseURL, manager);
  await page.goto(`/app/claims/${crypto.randomUUID()}`);
  await expect(page.getByRole("heading", { name: "Nicht gefunden" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Hauptnavigation" }).first()).toBeAttached();
});

test("rules read as sentences, not JSON", async ({ page, baseURL }) => {
  await signIn(page, baseURL, manager);
  await page.goto("/app/settings/rules");
  await expect(page.getByText("Wenn Schadensumme > CHF 10'000.00, dann Priorität «Hoch»")).toBeVisible();
  await expect(page.getByText('"amountCents"')).toHaveCount(0);
});

test("a skip link leads past the navigation", async ({ page, baseURL }) => {
  await signIn(page, baseURL, manager);
  await page.goto("/app/dashboard");
  await page.keyboard.press("Tab");
  const skip = page.getByRole("link", { name: "Zum Inhalt springen" });
  await expect(skip).toBeFocused();
  await skip.press("Enter");
  await expect(page.locator("main#inhalt")).toBeFocused();
});

test("a claim that does not exist is answered with a real 404", async ({ page, baseURL }) => {
  await signIn(page, baseURL, manager);
  const res = await page.goto(`/app/claims/${crypto.randomUUID()}`);
  expect(res!.status()).toBe(404);
});

test("a page past the end says so, instead of 'no matches'", async ({ page, baseURL }) => {
  await signIn(page, baseURL, manager);
  await page.goto(`/app/claims?search=E2E-UI-${suffix}&page=5`);
  await expect(page.getByText("Diese Seite gibt es nicht (insgesamt 2 Seiten).")).toBeVisible();
  await expect(page.getByText("Keine Fälle für diese Filter.")).toHaveCount(0);
});

test("search finds a policyholder by first and last name", async ({ page, baseURL }) => {
  await signIn(page, baseURL, manager);
  await page.goto("/app/claims?search=Petra%20Paging");
  await expect(page.getByText("27 Fälle · Seite 1 von 2")).toBeVisible();
});

test("'only open' hides done claims, and a type used only via the API can be filtered", async ({ page, baseURL }) => {
  const extra = await prisma.claim.create({
    data: {
      tenantId,
      customerId: (await prisma.customer.findFirstOrThrow({ where: { tenantId } })).id,
      claimNumber: `E2E-UI-${suffix}-PAID`,
      claimType: "Wasserschaden",
      incidentDate: new Date("2026-08-01"),
      description: "Synthetischer, bereits bezahlter Fall.",
      status: "PAID",
    },
  });
  try {
    await signIn(page, baseURL, manager);
    await page.goto("/app/claims?open=1");
    await expect(page.getByText("27 Fälle · Seite 1 von 2")).toBeVisible();
    await page.goto("/app/claims");
    await expect(page.getByText("28 Fälle · Seite 1 von 2")).toBeVisible();
    await page.getByLabel("Schadentyp").selectOption("Wasserschaden");
    await page.getByRole("button", { name: "Filtern" }).click();
    await expect(page.locator("tbody tr")).toHaveCount(1);
    await expect(page.getByText(`E2E-UI-${suffix}-PAID`)).toBeVisible();
  } finally {
    await prisma.claim.delete({ where: { id: extra.id } });
  }
});
