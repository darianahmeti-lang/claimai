import { test, expect, request } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import crypto from "node:crypto";

/**
 * Route-level authorization for a policyholder-portal login (role CUSTOMER),
 * against the running server.
 *
 * Two rules are checked, because the single-claim route enforced them while
 * the list and dashboard routes did not:
 *   - the claim list must show only that policyholder's own claims, the same
 *     restriction `assertClaimAccessible` applies to a single claim;
 *   - the dashboard KPIs are the insurer's portfolio figures and must not be
 *     readable from a portal login at all.
 *
 * The membership is created directly here because no API can mint a CUSTOMER
 * membership — which is exactly why these two gaps went unnoticed.
 */
const prisma = new PrismaClient();

test.describe("Policyholder portal scope", () => {
  const suffix = crypto.randomUUID().slice(0, 8);
  let sessionToken: string;
  let ownClaimId: string;
  let foreignClaimId: string;
  const created: { tenantId?: string; userId?: string } = {};

  test.beforeAll(async () => {
    const tenant = await prisma.tenant.create({
      data: { name: `Portal Scope ${suffix}`, slug: `portal-scope-${suffix}` },
    });
    created.tenantId = tenant.id;

    const portalUser = await prisma.user.create({
      data: { email: `portal-${suffix}@example.invalid`, passwordHash: "unused", emailVerifiedAt: new Date() },
    });
    created.userId = portalUser.id;
    await prisma.membership.create({
      data: { userId: portalUser.id, tenantId: tenant.id, role: "CUSTOMER", status: "ACTIVE" },
    });

    // This policyholder's own claim...
    const ownCustomer = await prisma.customer.create({
      data: { tenantId: tenant.id, userId: portalUser.id, firstName: "Eigen", lastName: "Melder", email: `own-${suffix}@example.invalid` },
    });
    const own = await prisma.claim.create({
      data: {
        tenantId: tenant.id,
        customerId: ownCustomer.id,
        claimNumber: `CL-TEST-${suffix}-1`,
        claimType: "Fahrzeug",
        incidentDate: new Date(),
        description: "Eigener Fall des Portal-Nutzers.",
        status: "RECEIVED",
      },
    });
    ownClaimId = own.id;

    // ...and another policyholder's claim at the same insurer.
    const otherCustomer = await prisma.customer.create({
      data: { tenantId: tenant.id, firstName: "Fremd", lastName: "Melder", email: `other-${suffix}@example.invalid` },
    });
    const foreign = await prisma.claim.create({
      data: {
        tenantId: tenant.id,
        customerId: otherCustomer.id,
        claimNumber: `CL-TEST-${suffix}-2`,
        claimType: "Hausrat",
        incidentDate: new Date(),
        description: "Fall eines anderen Versicherungsnehmers.",
        status: "RECEIVED",
      },
    });
    foreignClaimId = foreign.id;

    // A session for the portal user, shaped exactly like createSession does.
    sessionToken = crypto.randomBytes(32).toString("base64url");
    await prisma.session.create({
      data: {
        userId: portalUser.id,
        tokenHash: crypto.createHash("sha256").update(sessionToken).digest("hex"),
        expiresAt: new Date(Date.now() + 3600_000),
        mfaVerified: false,
      },
    });
  });

  test.afterAll(async () => {
    if (created.tenantId) {
      await prisma.session.deleteMany({ where: { userId: created.userId } });
      await prisma.claim.deleteMany({ where: { tenantId: created.tenantId } });
      await prisma.customer.deleteMany({ where: { tenantId: created.tenantId } });
      await prisma.membership.deleteMany({ where: { tenantId: created.tenantId } });
      await prisma.user.deleteMany({ where: { id: created.userId } });
      await prisma.tenant.deleteMany({ where: { id: created.tenantId } });
    }
    await prisma.$disconnect();
  });

  async function portalClient(baseURL: string | undefined) {
    const seed = await request.newContext({ baseURL });
    await seed.get("/login"); // picks up the CSRF cookie
    const { cookies } = await seed.storageState();
    const domain = new URL(baseURL ?? "http://localhost:3000").hostname;

    const base = { domain, path: "/", expires: Date.now() / 1000 + 3600, httpOnly: true, secure: false, sameSite: "Lax" as const };
    const csrf = cookies.find((c) => c.name === "claimai_csrf");
    const jar = [
      { ...base, name: "claimai_session", value: sessionToken },
      ...(csrf ? [{ ...base, name: csrf.name, value: csrf.value }] : []),
    ];
    return request.newContext({ baseURL, storageState: { cookies: jar, origins: [] } });
  }

  test("the claim list shows only the policyholder's own claims", async ({ baseURL }) => {
    const ctx = await portalClient(baseURL);
    const res = await ctx.get("/api/v1/claims");
    expect(res.status()).toBe(200);

    const body = await res.json();
    const ids = body.items.map((c: { id: string }) => c.id);
    expect(ids).toContain(ownClaimId);
    expect(ids).not.toContain(foreignClaimId);
  });

  test("list items carry only fields meant for the policyholder", async ({ baseURL }) => {
    await prisma.claim.update({ where: { id: ownClaimId }, data: { reserveAmountCents: 4_200_00, priority: "URGENT", aiStatus: "COMPLETED" } });
    const ctx = await portalClient(baseURL);
    const body = await (await ctx.get("/api/v1/claims")).json();
    const own = body.items.find((c: { id: string }) => c.id === ownClaimId);
    expect(Object.keys(own).sort()).toEqual(
      ["amountCents", "approvedAmountCents", "claimNumber", "claimType", "createdAt", "currency", "id", "incidentDate", "status"].sort(),
    );
    const raw = JSON.stringify(body);
    for (const internal of ["reserveAmountCents", "priority", "aiStatus", "assignedAgent", "idempotencyKey", "URGENT", "420000"]) {
      expect(raw).not.toContain(internal);
    }
  });

  test("filtering by priority or assignee reveals nothing to a policyholder", async ({ baseURL }) => {
    const ctx = await portalClient(baseURL);
    // The own claim is URGENT (set above); a filter for another priority would hide it if it applied.
    for (const q of ["priority=LOW", `assignedUserId=${crypto.randomUUID()}`]) {
      const ids = (await (await ctx.get(`/api/v1/claims?${q}`)).json()).items.map((c: { id: string }) => c.id);
      expect(ids, q).toEqual([ownClaimId]);
    }
  });

  test("a search by name stays within the policyholder's own claims", async ({ baseURL }) => {
    const ctx = await portalClient(baseURL);
    const ids = (await (await ctx.get("/api/v1/claims?search=Fremd%20Melder")).json()).items.map((c: { id: string }) => c.id);
    expect(ids).toEqual([]);
    const own = (await (await ctx.get("/api/v1/claims?search=Eigen%20Melder")).json()).items.map((c: { id: string }) => c.id);
    expect(own).toEqual([ownClaimId]);
  });

  test("the dashboard page sends a policyholder to their own claims", async ({ page, baseURL }) => {
    const domain = new URL(baseURL ?? "http://localhost:3000").hostname;
    await page.context().addCookies([{ name: "claimai_session", value: sessionToken, domain, path: "/" }]);
    await page.goto("/app/dashboard");
    await expect(page).toHaveURL(/\/app\/claims$/);
    await expect(page.getByRole("heading", { name: "Meine Fälle" })).toBeVisible();
    await expect(page.getByText("Schadenvolumen")).toHaveCount(0);
    await expect(page.getByText(`CL-TEST-${suffix}-2`)).toHaveCount(0);
  });

  test("the audit report is not available to a policyholder, not even for their own claim", async ({ page, baseURL }) => {
    const domain = new URL(baseURL ?? "http://localhost:3000").hostname;
    await page.context().addCookies([{ name: "claimai_session", value: sessionToken, domain, path: "/" }]);
    for (const id of [ownClaimId, foreignClaimId]) {
      const res = await page.goto(`/app/claims/${id}/bericht`);
      expect(res?.status(), id).toBe(404);
      await expect(page.getByText("Prüfbericht")).toHaveCount(0);
    }
    await page.goto(`/app/claims/${ownClaimId}`);
    await expect(page.getByRole("link", { name: "Prüfbericht" })).toHaveCount(0);
  });

  test("the insurer's dashboard KPIs are not readable from a portal login", async ({ baseURL }) => {
    const ctx = await portalClient(baseURL);
    const res = await ctx.get("/api/v1/dashboard/kpis");
    expect(res.status()).toBe(403);
  });
});
