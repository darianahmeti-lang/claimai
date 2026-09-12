import { test, expect, request } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { clientForUser, onboardTenant } from "./helpers";

const prisma = new PrismaClient();

/**
 * Tenant isolation & unauthorized access (spec §4, §57, §134): two
 * independently-registered tenants must never see each other's claims, and
 * an unauthenticated caller must never reach protected data.
 */
test.describe("Tenant isolation & access control", () => {
  test.afterAll(async () => {
    await prisma.$disconnect();
  });

  test("an unauthenticated request to the claims API is rejected", async ({ baseURL }) => {
    const ctx = await request.newContext({ baseURL });
    const res = await ctx.get("/api/v1/claims");
    expect(res.status()).toBe(401);
  });

  test("two separately-registered tenants cannot see each other's claims", async ({ baseURL }) => {
    const unique = Date.now();

    // Each insurer is onboarded the only way the product allows: a super
    // admin opens the tenant and invites its first administrator, who
    // activates the account from the emailed link.
    async function onboardAndLogin(label: string) {
      const onboarded = await onboardTenant(baseURL, prisma, `iso-${label}-${unique}`);
      const ctx = await clientForUser(baseURL, prisma, onboarded.adminUserId);
      return { ctx, onboarded };
    }

    const a = await onboardAndLogin("a");
    const b = await onboardAndLogin("b");
    const tenantAClient = a.ctx;
    const tenantBClient = b.ctx;

    const cookiesA = (await tenantAClient.storageState()).cookies;
    const csrfA = cookiesA.find((c) => c.name === "claimai_csrf")?.value ?? "";

    const createRes = await tenantAClient.post("/api/v1/public/claims", {
      multipart: {
        payload: JSON.stringify({
          tenantSlug: a.onboarded.tenantSlug,
          firstName: "Kunde",
          lastName: "A",
          email: "kunde.a@example.invalid",
          claimType: "Fahrzeug",
          incidentDate: "2026-01-01",
          description: "Isolationstest Schadenfall für Mandant A.",
          confirmedAccurate: true,
        }),
      },
      headers: { "x-csrf-token": csrfA },
    });
    expect(createRes.ok()).toBeTruthy();
    const created = await createRes.json();

    // Tenant A can see its own claim.
    const listA = await (await tenantAClient.get("/api/v1/claims")).json();
    expect(listA.items.some((c: { id: string }) => c.id === created.claimId)).toBe(true);

    // Tenant B must not be able to see tenant A's claim, either through its
    // own (empty, tenant-scoped) list or via a direct ID lookup (IDOR check).
    const listB = await (await tenantBClient.get("/api/v1/claims")).json();
    expect(listB.items.some((c: { id: string }) => c.id === created.claimId)).toBe(false);

    const directLookup = await tenantBClient.get(`/api/v1/claims/${created.claimId}`);
    expect(directLookup.status()).toBe(403);
  });
});
