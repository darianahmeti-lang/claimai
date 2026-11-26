import { test, expect } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import crypto from "node:crypto";
import { clientForUser } from "./helpers";

/**
 * Route-level checks for the Phase 2 security fixes, against the running
 * server (docs/ASSESSMENT.md): read-only roles cannot write to a claim, a
 * policyholder receives only the allow-listed claim view (API and page),
 * and privacy deletion cannot reach another tenant. Synthetic data only.
 */
const prisma = new PrismaClient();
const suffix = crypto.randomUUID().slice(0, 8);

async function setup(label: string) {
  const tenant = await prisma.tenant.create({ data: { name: `E2E Hardening ${label} ${suffix}`, slug: `e2e-hard-${label}-${suffix}` } });
  const mk = async (role: "TENANT_ADMIN" | "VIEWER" | "AUDITOR" | "CUSTOMER") => {
    const user = await prisma.user.create({
      data: { email: `e2e-hard-${label}-${role.toLowerCase()}-${suffix}@example.invalid`, passwordHash: "unused", emailVerifiedAt: new Date() },
    });
    await prisma.membership.create({ data: { userId: user.id, tenantId: tenant.id, role, status: "ACTIVE", acceptedAt: new Date() } });
    return user;
  };
  const admin = await mk("TENANT_ADMIN");
  const viewer = await mk("VIEWER");
  const auditor = await mk("AUDITOR");
  const portal = await mk("CUSTOMER");
  const customer = await prisma.customer.create({
    data: { tenantId: tenant.id, userId: portal.id, firstName: "Paula", lastName: "Portal", email: portal.email },
  });
  const claim = await prisma.claim.create({
    data: {
      tenantId: tenant.id,
      claimNumber: `E2E-HARD-${label}-${suffix}`,
      customerId: customer.id,
      claimType: "Haushalt",
      incidentDate: new Date("2026-04-01"),
      description: "Synthetischer Fall für die Sicherheitsprüfung.",
      status: "MANUAL_REVIEW",
      reserveAmountCents: 420000,
      assignedUserId: admin.id,
    },
  });
  await prisma.message.create({ data: { tenantId: tenant.id, claimId: claim.id, authorType: "AGENT", visibility: "INTERNAL", body: "Interne Notiz: Duplikat prüfen" } });
  await prisma.aIRun.create({
    data: { tenantId: tenant.id, claimId: claim.id, provider: "mock", model: "m", promptVersion: "v", status: "COMPLETED", output: { recommendation: { action: "REFER_TO_SPECIALIST" } } },
  });
  return { tenant, admin, viewer, auditor, portal, claim };
}

let a: Awaited<ReturnType<typeof setup>>;
let b: Awaited<ReturnType<typeof setup>>;

test.beforeAll(async () => {
  a = await setup("a");
  b = await setup("b");
});

test.afterAll(async () => {
  await prisma.$disconnect();
});

test("viewers and auditors cannot add messages or documents to a claim", async ({ baseURL }) => {
  for (const user of [a.viewer, a.auditor]) {
    const api = await clientForUser(baseURL, prisma, user.id);
    const msg = await api.post(`/api/v1/claims/${a.claim.id}/messages`, { data: { body: "Hallo", visibility: "CUSTOMER" } });
    expect(msg.status()).toBe(403);
    const upload = await api.post(`/api/v1/claims/${a.claim.id}/documents`, {
      multipart: { files: { name: "x.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n%%EOF") } },
    });
    expect(upload.status()).toBe(403);
  }
  expect(await prisma.message.count({ where: { claimId: a.claim.id, body: "Hallo" } })).toBe(0);
});

test("a policyholder gets the allow-listed claim view from the API and the page", async ({ baseURL, page }) => {
  const api = await clientForUser(baseURL, prisma, a.portal.id);
  const res = await api.get(`/api/v1/claims/${a.claim.id}`);
  expect(res.ok()).toBeTruthy();
  const body = await res.text();
  for (const secret of ["Interne Notiz", "REFER_TO_SPECIALIST", "reserveAmountCents", a.admin.email]) {
    expect(body).not.toContain(secret);
  }

  const token = (await api.storageState()).cookies.find((c) => c.name === "claimai_session")!.value;
  await page.context().addCookies([{ name: "claimai_session", value: token, domain: new URL(baseURL!).hostname, path: "/" }]);
  const pageRes = await page.goto(`/app/claims/${a.claim.id}`);
  const html = (await pageRes!.text()) + (await page.content());
  for (const secret of ["Interne Notiz", "REFER_TO_SPECIALIST", a.admin.email]) {
    expect(html).not.toContain(secret);
  }
  await expect(page.getByRole("button", { name: "AI-Analyse" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Audit-Log" })).toHaveCount(0);
});

test("privacy deletion cannot reach another tenant's claim", async ({ baseURL }) => {
  const api = await clientForUser(baseURL, prisma, a.admin.id);
  const res = await api.post("/api/v1/privacy/delete", { data: { targetType: "CLAIM", targetId: b.claim.id } });
  expect(res.status()).toBe(404);
  expect((await prisma.claim.findUniqueOrThrow({ where: { id: b.claim.id } })).deletedAt).toBeNull();
});

test("tenant webhook management requires the CSRF token", async ({ baseURL }) => {
  const api = await clientForUser(baseURL, prisma, a.admin.id);
  // Same session, but without the double-submit header the helper adds.
  const res = await api.delete(`/api/v1/tenant/webhooks/${crypto.randomUUID()}`, { headers: { "x-csrf-token": "" } });
  expect(res.status()).toBe(403);
  expect((await res.json()).error.code).toBe("CSRF_VALIDATION_FAILED");
});
