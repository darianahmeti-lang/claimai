import { test, expect, request } from "@playwright/test";
import { hash } from "@node-rs/argon2";
import { PrismaClient } from "@prisma/client";
import crypto from "node:crypto";
import { clientForUser } from "./helpers";

/**
 * Route-level checks for the Phase 2 security fixes, against the running
 * server (docs/ASSESSMENT.md): read-only roles cannot write to a claim, a
 * policyholder receives only the allow-listed claim view (API and page),
 * privacy deletion cannot reach another tenant, and the remaining route-level
 * fixes (S4, S6, S8, S12) hold. Synthetic data only.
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
  // Remove everything this spec created (synthetic tenants, users, claims).
  const tenantIds = [a.tenant.id, b.tenant.id];
  const users = await prisma.user.findMany({ where: { email: { contains: `-${suffix}@example.invalid` } }, select: { id: true } });
  const userIds = users.map((u) => u.id);
  await prisma.auditLog.deleteMany({ where: { OR: [{ tenantId: { in: tenantIds } }, { actorUserId: { in: userIds } }] } });
  await prisma.claim.deleteMany({ where: { tenantId: { in: tenantIds } } });
  await prisma.customer.deleteMany({ where: { tenantId: { in: tenantIds } } });
  await prisma.session.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.membership.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.tenant.deleteMany({ where: { id: { in: tenantIds } } });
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
  // The tab bar is there (so the checks below are not vacuous), without the staff-only tabs.
  await expect(page.getByRole("tab", { name: "Dokumente" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "AI-Analyse" })).toHaveCount(0);
  await expect(page.getByRole("tab", { name: "Audit-Log" })).toHaveCount(0);
});

test("privacy deletion cannot reach another tenant's claim", async ({ baseURL }) => {
  const api = await clientForUser(baseURL, prisma, a.admin.id);
  const res = await api.post("/api/v1/privacy/delete", { data: { targetType: "CLAIM", targetId: b.claim.id } });
  expect(res.status()).toBe(404);
  expect((await prisma.claim.findUniqueOrThrow({ where: { id: b.claim.id } })).deletedAt).toBeNull();
});

test("the last active admin cannot delete their own account (S15)", async ({ baseURL }) => {
  const api = await clientForUser(baseURL, prisma, a.admin.id);
  const res = await api.post("/api/v1/privacy/delete", { data: { targetType: "ACCOUNT" } });
  expect(res.status()).toBe(409);
  expect((await res.json()).error.code).toBe("DELETION_REFUSED");
  expect((await prisma.user.findUniqueOrThrow({ where: { id: a.admin.id } })).deletedAt).toBeNull();
});

test("tenant webhook management requires the CSRF token", async ({ baseURL }) => {
  const api = await clientForUser(baseURL, prisma, a.admin.id);
  // Same session, but without the double-submit header the helper adds.
  const res = await api.delete(`/api/v1/tenant/webhooks/${crypto.randomUUID()}`, { headers: { "x-csrf-token": "" } });
  expect(res.status()).toBe(403);
  expect((await res.json()).error.code).toBe("CSRF_VALIDATION_FAILED");
});

test("S4: second-factor codes are limited per account, whatever the client claims its IP is", async ({ baseURL }) => {
  const password = "correct-horse-battery-staple-9";
  const user = await prisma.user.create({
    data: { email: `e2e-hard-mfa-${suffix}@example.invalid`, passwordHash: await hash(password), emailVerifiedAt: new Date(), mfaEnabled: true },
  });
  const ctx = await request.newContext({ baseURL });
  await ctx.get("/login");
  const csrf = (await ctx.storageState()).cookies.find((c) => c.name === "claimai_csrf")!.value;
  const login = await ctx.post("/api/v1/auth/login", { headers: { "x-csrf-token": csrf }, data: { email: user.email, password } });
  expect((await login.json()).mfaRequired).toBe(true);

  const statuses: number[] = [];
  for (let i = 1; i <= 11; i++) {
    const res = await ctx.post("/api/v1/auth/mfa/verify", {
      headers: { "x-csrf-token": csrf, "x-forwarded-for": `198.51.100.${i}` },
      data: { code: "000000" },
    });
    statuses.push(res.status());
  }
  expect(statuses.slice(0, 10).every((s) => s === 401)).toBe(true);
  expect(statuses[10]).toBe(429);
});

test("a policyholder's message list carries no staff names or ids", async ({ baseURL }) => {
  await prisma.user.update({ where: { id: a.admin.id }, data: { firstName: "Hanna", lastName: `Handler${suffix}` } });
  await prisma.message.create({ data: { tenantId: a.tenant.id, claimId: a.claim.id, authorType: "AGENT", authorUserId: a.admin.id, visibility: "CUSTOMER", body: "Wir prüfen Ihre Meldung." } });
  const api = await clientForUser(baseURL, prisma, a.portal.id);
  const res = await api.get(`/api/v1/claims/${a.claim.id}/messages`);
  expect(res.ok()).toBeTruthy();
  const body = await res.text();
  expect(body).toContain("Wir prüfen Ihre Meldung.");
  for (const hidden of [`Handler${suffix}`, a.admin.id, "authorUser", "Interne Notiz"]) expect(body).not.toContain(hidden);
});

test("a locked account answers like wrong credentials, so login reveals no account", async ({ baseURL }) => {
  const user = await prisma.user.create({
    data: { email: `e2e-hard-lock-${suffix}@example.invalid`, passwordHash: await hash("correct-horse-battery-staple-7"), emailVerifiedAt: new Date() },
  });
  const ctx = await request.newContext({ baseURL });
  await ctx.get("/login");
  const csrf = (await ctx.storageState()).cookies.find((c) => c.name === "claimai_csrf")!.value;
  const attempt = async (email: string) => {
    const res = await ctx.post("/api/v1/auth/login", { headers: { "x-csrf-token": csrf }, data: { email, password: "wrong-password-123" } });
    return { status: res.status(), code: (await res.json()).error?.code };
  };
  const unknown = await attempt(`e2e-hard-nobody-${suffix}@example.invalid`);
  const answers = [];
  for (let i = 0; i < 5; i++) answers.push(await attempt(user.email));
  // The fifth attempt locks the account; its answer must not differ.
  expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).lockedUntil).not.toBeNull();
  expect(answers.every((x) => x.status === unknown.status && x.code === unknown.code)).toBe(true);
  expect(unknown).toEqual({ status: 401, code: "INVALID_CREDENTIALS" });
});

test("S8: the last admin cannot be demoted", async ({ baseURL }) => {
  const api = await clientForUser(baseURL, prisma, a.admin.id);
  const res = await api.patch(`/api/v1/tenant/users/${a.admin.id}/role`, { data: { role: "MANAGER" } });
  expect(res.status()).toBe(409);
  expect((await prisma.membership.findFirstOrThrow({ where: { userId: a.admin.id, tenantId: a.tenant.id } })).role).toBe("TENANT_ADMIN");
});

test("S12: claims are assigned to staff only, and a reason has a length limit", async ({ baseURL }) => {
  const api = await clientForUser(baseURL, prisma, a.admin.id);
  const toViewer = await api.patch(`/api/v1/claims/${a.claim.id}`, { data: { action: "ASSIGN", assigneeUserId: a.viewer.id } });
  expect(toViewer.status()).toBe(403);
  const long = await api.patch(`/api/v1/claims/${a.claim.id}`, {
    data: { action: "TRANSITION_STATUS", toStatus: "NEEDS_INFORMATION", reason: "x".repeat(2001) },
  });
  expect(long.status()).toBe(400);
});

test("S12: a human decision on an AI run is recorded once and only for a completed run", async ({ baseURL }) => {
  const api = await clientForUser(baseURL, prisma, a.admin.id);
  const run = await prisma.aIRun.findFirstOrThrow({ where: { claimId: a.claim.id } });
  const first = await api.post(`/api/v1/claims/${a.claim.id}/ai-runs/${run.id}/decision`, { data: { decision: "ACCEPTED" } });
  expect(first.status()).toBe(200);
  const second = await api.post(`/api/v1/claims/${a.claim.id}/ai-runs/${run.id}/decision`, {
    data: { decision: "OVERRIDDEN", overrideReason: "Nachträglich anders" },
  });
  expect(second.status()).toBe(409);
  expect((await prisma.aIRun.findUniqueOrThrow({ where: { id: run.id } })).humanDecision).toBe("ACCEPTED");

  const running = await prisma.aIRun.create({
    data: { tenantId: a.tenant.id, claimId: a.claim.id, provider: "mock", model: "m", promptVersion: "v", status: "RUNNING" },
  });
  const early = await api.post(`/api/v1/claims/${a.claim.id}/ai-runs/${running.id}/decision`, { data: { decision: "ACCEPTED" } });
  expect(early.status()).toBe(409);
});

test("S12: responses carry no framework fingerprint", async ({ baseURL }) => {
  const res = await (await request.newContext({ baseURL })).get("/login");
  expect(res.headers()["x-powered-by"]).toBeUndefined();
});
