import { test, expect, type APIRequestContext } from "@playwright/test";
import { PrismaClient, type Role } from "@prisma/client";
import crypto from "node:crypto";
import { clientForUser } from "./helpers";

const prisma = new PrismaClient();

/**
 * The public legal pages used to show literal template placeholders
 * ({{COMPANY_NAME}}, {{COMPANY_ADDRESS}}, {{CONTACT_EMAIL}}) and there was no
 * Impressum. The provider's details now come from LEGAL_* settings; the
 * server under test runs with the same environment as this process, so the
 * expected text is read from there.
 */
const provider = process.env.LEGAL_COMPANY_NAME
  ? {
      name: process.env.LEGAL_COMPANY_NAME,
      address: process.env.LEGAL_COMPANY_ADDRESS ?? "",
      email: process.env.LEGAL_CONTACT_EMAIL ?? "",
    }
  : null;

test.describe("Public legal pages", () => {
  for (const path of ["/", "/pricing", "/product", "/security", "/impressum", "/privacy", "/terms"]) {
    test(`${path} shows no template placeholders or source-code paths`, async ({ page }) => {
      const res = await page.goto(path);
      expect(res?.status()).toBe(200);
      const body = page.locator("body");
      await expect(body).not.toContainText("{{");
      // Customers cannot open files in the repository; the privacy and
      // security pages used to point them at docs/*.md.
      await expect(body).not.toContainText("docs/");
      await expect(body).not.toContainText("Quellcode");
    });
  }

  test("the privacy policy says where to ask for the list of subprocessors", async ({ page }) => {
    await page.goto("/privacy");
    const section = page.locator("article p", { hasText: "Subprozessoren" });
    await expect(section).toContainText("auf Anfrage");
    if (provider) {
      await expect(section.getByRole("link", { name: provider.email })).toHaveAttribute("href", `mailto:${provider.email}`);
    }
  });

  test("the Impressum names the provider, or says plainly that the details are missing", async ({ page }) => {
    await page.goto("/impressum");
    await expect(page.getByRole("heading", { name: "Impressum" })).toBeVisible();
    if (provider) {
      await expect(page.getByText(provider.name, { exact: true })).toBeVisible();
      await expect(page.getByText(provider.address, { exact: true })).toBeVisible();
      await expect(page.getByRole("link", { name: provider.email })).toHaveAttribute("href", `mailto:${provider.email}`);
      await expect(page.getByTestId("legal-entity-missing")).toHaveCount(0);
    } else {
      await expect(page.getByTestId("legal-entity-missing")).toBeVisible();
    }
  });

  test("the privacy policy and terms name the same provider", async ({ page }) => {
    for (const path of ["/privacy", "/terms"]) {
      await page.goto(path);
      if (provider) {
        await expect(page.locator("article")).toContainText(provider.name);
      } else {
        await expect(page.getByTestId("legal-entity-missing")).toBeVisible();
      }
    }
  });

  test("the footer links to the Impressum", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("contentinfo").getByRole("link", { name: "Impressum" }).click();
    await expect(page).toHaveURL(/\/impressum$/);
  });
});

/**
 * Without a payment provider, checkout used to activate the plan directly.
 * That is gone; what remains to pin down is that the refusal is an
 * understandable 409 rather than a 500, and that it leaves no subscription
 * behind.
 */
test.describe("Checkout without a configured payment provider", () => {
  const suffix = crypto.randomUUID().slice(0, 8);
  let tenantId: string;
  const userIds: string[] = [];
  let admin: APIRequestContext;
  let agent: APIRequestContext;

  async function member(key: string, role: Role) {
    const user = await prisma.user.create({
      data: { email: `e2e-bill-${key}-${suffix}@example.invalid`, passwordHash: "unused", emailVerifiedAt: new Date() },
    });
    await prisma.membership.create({ data: { userId: user.id, tenantId, role, status: "ACTIVE" } });
    userIds.push(user.id);
    return user.id;
  }

  test.beforeAll(async ({ baseURL }) => {
    tenantId = (await prisma.tenant.create({ data: { name: `E2E Billing ${suffix}`, slug: `e2e-bill-${suffix}` } })).id;
    admin = await clientForUser(baseURL, prisma, await member("admin", "TENANT_ADMIN"));
    agent = await clientForUser(baseURL, prisma, await member("agent", "CLAIMS_AGENT"));
  });

  test.afterAll(async () => {
    await prisma.subscription.deleteMany({ where: { tenantId } });
    await prisma.auditLog.deleteMany({ where: { tenantId } });
    await prisma.session.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.membership.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.tenant.deleteMany({ where: { id: tenantId } });
    await prisma.$disconnect();
  });

  test("a tenant admin is told billing is not set up, and no plan is activated", async () => {
    const res = await admin.post("/api/v1/billing/checkout", { data: { planId: "starter" } });
    expect(res.status()).toBe(409);
    const body = await res.json();
    expect(body.error.code).toBe("BILLING_NOT_CONFIGURED");
    expect(body.error.message).toContain("kein Abonnement aktiviert");

    expect(await prisma.subscription.findUnique({ where: { tenantId } })).toBeNull();
  });

  test("a claims agent may not start a checkout at all", async () => {
    const res = await agent.post("/api/v1/billing/checkout", { data: { planId: "starter" } });
    expect(res.status()).toBe(403);
    expect(await prisma.subscription.findUnique({ where: { tenantId } })).toBeNull();
  });
});
