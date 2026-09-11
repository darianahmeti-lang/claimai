import { test, expect, request } from "@playwright/test";
import { verificationTokenFor } from "./helpers";

/**
 * Tenant isolation & unauthorized access (spec §4, §57, §134): two
 * independently-registered tenants must never see each other's claims, and
 * an unauthenticated caller must never reach protected data.
 */
test.describe("Tenant isolation & access control", () => {
  test("an unauthenticated request to the claims API is rejected", async ({ baseURL }) => {
    const ctx = await request.newContext({ baseURL });
    const res = await ctx.get("/api/v1/claims");
    expect(res.status()).toBe(401);
  });

  test("two separately-registered tenants cannot see each other's claims", async ({ baseURL }) => {
    const unique = Date.now();

    async function registerAndLogin(label: string) {
      const ctx = await request.newContext({ baseURL });
      await ctx.get("/"); // picks up the CSRF cookie
      const cookies = await ctx.storageState();
      const csrf = cookies.cookies.find((c) => c.name === "claimai_csrf")?.value ?? "";

      const email = `iso-${label}-${unique}@example.invalid`;
      const password = "correct-horse-battery-staple-1";

      await ctx.post("/api/v1/auth/register", {
        headers: { "x-csrf-token": csrf },
        data: { email, password, firstName: label, lastName: "Tester", tenantName: `Isolation ${label} ${unique}` },
      });
      // Login is refused until the address is confirmed, so complete the
      // real verification step first using the link that was emailed.
      await ctx.post("/api/v1/auth/verify-email", {
        headers: { "x-csrf-token": csrf },
        data: { token: verificationTokenFor(email) },
      });
      const login = await ctx.post("/api/v1/auth/login", {
        headers: { "x-csrf-token": csrf },
        data: { email, password },
      });
      expect(login.ok()).toBeTruthy();
      return ctx;
    }

    const tenantAClient = await registerAndLogin("A");
    const tenantBClient = await registerAndLogin("B");

    const cookiesA = (await tenantAClient.storageState()).cookies;
    const csrfA = cookiesA.find((c) => c.name === "claimai_csrf")?.value ?? "";
    const tenantsA = await (await tenantAClient.get("/api/v1/tenants")).json();
    const tenantASlugRes = await tenantAClient.get("/api/v1/tenant/settings");
    const tenantASettings = await tenantASlugRes.json();

    const createRes = await tenantAClient.post("/api/v1/public/claims", {
      multipart: {
        payload: JSON.stringify({
          tenantSlug: tenantASettings.tenant.slug,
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

    void tenantsA; // (kept for readability of what was fetched above)
  });
});
