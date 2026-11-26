import { test, expect, request } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { clientForUser } from "./helpers";

/**
 * F1 + F2 through the running app (mock e-mail, worker running):
 * a claims handler sends a question, the claimant answers through the
 * e-mailed link without an account and uploads a document, the handler sees
 * the answer; roles and tenants are enforced. Then an admin deactivates and
 * reactivates a team member. Synthetic data only.
 */
const prisma = new PrismaClient();
const suffix = crypto.randomUUID().slice(0, 8);
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const created = { tenants: [] as string[], users: [] as string[] };

async function tenant(label: string) {
  const t = await prisma.tenant.create({ data: { name: `Versicherung ${label} ${suffix}`, slug: `e2e-rf-${label}-${suffix}` } });
  created.tenants.push(t.id);
  return t;
}
async function member(tenantId: string, role: "TENANT_ADMIN" | "CLAIMS_AGENT" | "VIEWER" | "CUSTOMER", label: string) {
  const u = await prisma.user.create({ data: { email: `e2e-rf-${label}-${suffix}@example.invalid`, passwordHash: "unused", emailVerifiedAt: new Date() } });
  created.users.push(u.id);
  await prisma.membership.create({ data: { userId: u.id, tenantId, role, status: "ACTIVE" } });
  return u.id;
}

function linkFromOutbox(marker: string): string | null {
  const dir = path.join(process.cwd(), ".local-outbox");
  if (!fs.existsSync(dir)) return null;
  const html = fs
    .readdirSync(dir)
    .sort()
    .reverse()
    .map((f) => fs.readFileSync(path.join(dir, f), "utf-8"))
    .find((h) => h.includes(marker));
  const m = /\/rueckfrage\/([A-Za-z0-9_-]+)/.exec(html ?? "");
  return m ? `/rueckfrage/${m[1]}` : null;
}

let A: { id: string }, B: { id: string };
let admin: string, agent: string, viewer: string, portal: string, adminB: string;
let claimId: string;

test.beforeAll(async () => {
  A = await tenant("a");
  B = await tenant("b");
  admin = await member(A.id, "TENANT_ADMIN", "admin");
  agent = await member(A.id, "CLAIMS_AGENT", "agent");
  viewer = await member(A.id, "VIEWER", "viewer");
  portal = await member(A.id, "CUSTOMER", "portal");
  adminB = await member(B.id, "TENANT_ADMIN", "adminb");
  const customer = await prisma.customer.create({
    data: { tenantId: A.id, firstName: "Rita", lastName: "Rückfrage", email: `e2e-rf-claimant-${suffix}@example.invalid` },
  });
  claimId = (
    await prisma.claim.create({
      data: {
        tenantId: A.id,
        claimNumber: `E2E-RF-${suffix}`,
        customerId: customer.id,
        claimType: "Haushalt",
        incidentDate: new Date("2026-06-01"),
        description: "Synthetischer Fall für Rückfragen.",
        status: "MANUAL_REVIEW",
      },
    })
  ).id;
});

test.afterAll(async () => {
  await prisma.emailEvent.deleteMany({ where: { tenantId: { in: created.tenants } } });
  await prisma.notification.deleteMany({ where: { tenantId: { in: created.tenants } } });
  await prisma.auditLog.deleteMany({ where: { tenantId: { in: created.tenants } } });
  await prisma.document.deleteMany({ where: { tenantId: { in: created.tenants } } });
  await prisma.claim.deleteMany({ where: { tenantId: { in: created.tenants } } });
  await prisma.customer.deleteMany({ where: { tenantId: { in: created.tenants } } });
  await prisma.session.deleteMany({ where: { userId: { in: created.users } } });
  await prisma.membership.deleteMany({ where: { userId: { in: created.users } } });
  await prisma.user.deleteMany({ where: { id: { in: created.users } } });
  await prisma.tenant.deleteMany({ where: { id: { in: created.tenants } } });
  await prisma.$disconnect();
});

test("a handler asks, the claimant answers via the e-mailed link with a document, the handler sees it", async ({ page, browser, baseURL }) => {
  const marker = `[${suffix}-ui]`;
  const api = await clientForUser(baseURL, prisma, agent);
  const token = (await api.storageState()).cookies.find((c) => c.name === "claimai_session")!.value;
  await page.context().addCookies([{ name: "claimai_session", value: token, domain: new URL(baseURL!).hostname, path: "/" }]);

  await page.goto(`/app/claims/${claimId}`);
  await page.getByRole("button", { name: "Kommunikation" }).click();
  await page.getByRole("radio", { name: /Rückfrage per E-Mail/ }).check();
  await page.getByLabel("Nachricht", { exact: true }).fill(`Bitte senden Sie uns ein Foto des Schadens. ${marker}`);
  await page.getByRole("button", { name: "Rückfrage senden" }).click();
  await expect(page.getByText("Rückfrage wird per E-Mail an die meldende Person gesendet.")).toBeVisible();
  await expect.poll(async () => (await prisma.claim.findUniqueOrThrow({ where: { id: claimId } })).status).toBe("NEEDS_INFORMATION");

  // The worker sends the mail (mock provider writes it to .local-outbox).
  await expect.poll(() => linkFromOutbox(marker), { timeout: 20_000 }).not.toBeNull();
  const link = linkFromOutbox(marker)!;

  // The claimant has no account: a fresh browser context.
  const claimant = await browser.newContext({ baseURL });
  const cp = await claimant.newPage();
  await cp.goto(link);
  await expect(cp.getByRole("heading", { name: "Rückfrage zu Ihrer Schadenmeldung" })).toBeVisible();
  await expect(cp.getByText(`Bitte senden Sie uns ein Foto des Schadens. ${marker}`)).toBeVisible();
  await expect(cp.getByText(/Synthetischer Fall/)).toHaveCount(0); // the claim description is not shown
  await cp.getByLabel("Ihre Antwort").fill("Foto anbei.");
  await cp.getByLabel("Dokumente (optional)").setInputFiles({ name: "schaden.png", mimeType: "image/png", buffer: PNG });
  await cp.getByRole("button", { name: "Antwort senden" }).click();
  await expect(cp.getByText("Vielen Dank. Ihre Antwort ist bei uns eingegangen.")).toBeVisible();
  await claimant.close();

  expect(await prisma.message.count({ where: { claimId, authorType: "CUSTOMER", body: "Foto anbei." } })).toBe(1);
  expect(await prisma.document.count({ where: { claimId, originalFilename: "schaden.png", uploadedById: null } })).toBe(1);

  await page.reload();
  await page.getByRole("button", { name: "Kommunikation" }).click();
  await expect(page.getByText("Foto anbei.")).toBeVisible();
  await expect(page.getByText(/beantwortet/)).toBeVisible();
});

test("a handler can still write to the policyholder in the portal without an e-mail", async ({ page, baseURL }) => {
  const api = await clientForUser(baseURL, prisma, agent);
  const token = (await api.storageState()).cookies.find((c) => c.name === "claimai_session")!.value;
  await page.context().addCookies([{ name: "claimai_session", value: token, domain: new URL(baseURL!).hostname, path: "/" }]);
  const emailsBefore = await prisma.emailEvent.count({ where: { claimId } });

  await page.goto(`/app/claims/${claimId}`);
  await page.getByRole("button", { name: "Kommunikation" }).click();
  await page.getByRole("radio", { name: "Nachricht an Kunde (Portal)" }).check();
  await page.getByLabel("Nachricht", { exact: true }).fill(`Portal-Nachricht ${suffix}`);
  await page.getByRole("button", { name: "Speichern" }).click();
  await expect(page.getByText(`Portal-Nachricht ${suffix}`)).toBeVisible();

  await expect
    .poll(() => prisma.message.findFirst({ where: { claimId, body: `Portal-Nachricht ${suffix}` }, select: { visibility: true } }))
    .toEqual({ visibility: "CUSTOMER" });
  expect(await prisma.emailEvent.count({ where: { claimId } })).toBe(emailsBefore);
});

test("only claims staff of the tenant can send questions", async ({ baseURL }) => {
  const body = { data: { question: "Unberechtigte Rückfrage", markNeedsInformation: false } };
  for (const user of [viewer, portal]) {
    expect((await (await clientForUser(baseURL, prisma, user)).post(`/api/v1/claims/${claimId}/claimant-requests`, body)).status()).toBe(403);
  }
  expect((await (await clientForUser(baseURL, prisma, adminB)).post(`/api/v1/claims/${claimId}/claimant-requests`, body)).status()).toBe(403);
  expect((await (await clientForUser(baseURL, prisma, adminB)).get(`/api/v1/claims/${claimId}/claimant-requests`)).status()).toBe(403);
  expect(await prisma.message.count({ where: { claimId, body: "Unberechtigte Rückfrage" } })).toBe(0);
});

test("an unknown or revoked link is refused on the page and the API", async ({ baseURL, page }) => {
  const fake = crypto.randomBytes(32).toString("base64url");
  await page.goto(`/rueckfrage/${fake}`);
  await expect(page.getByRole("heading", { name: "Link ungültig oder abgelaufen" })).toBeVisible();

  const anon = await request.newContext({ baseURL });
  await anon.get("/login");
  const csrf = (await anon.storageState()).cookies.find((c) => c.name === "claimai_csrf")!.value;
  const res = await anon.post(`/api/v1/public/claimant-requests/${fake}`, { headers: { "x-csrf-token": csrf }, multipart: { answer: "Hallo" } });
  expect(res.status()).toBe(404);

  // Revoke a real request, then its link stops working.
  const marker = `[${suffix}-rev]`;
  const api = await clientForUser(baseURL, prisma, agent);
  const created = await api.post(`/api/v1/claims/${claimId}/claimant-requests`, { data: { question: `Widerruf-Test ${marker}`, markNeedsInformation: false } });
  expect(created.status()).toBe(201);
  const requestId = (await created.json()).request.id;
  await expect.poll(() => linkFromOutbox(marker), { timeout: 20_000 }).not.toBeNull();
  expect((await api.delete(`/api/v1/claims/${claimId}/claimant-requests/${requestId}`)).status()).toBe(200);
  await page.goto(linkFromOutbox(marker)!);
  await expect(page.getByRole("heading", { name: "Link ungültig oder abgelaufen" })).toBeVisible();
});

test("an admin deactivates a team member, who is logged out at once, and reactivates them", async ({ baseURL, page }) => {
  const agentApi = await clientForUser(baseURL, prisma, agent);
  expect((await agentApi.get("/api/v1/claims")).status()).toBe(200);

  const adminApi = await clientForUser(baseURL, prisma, admin);
  const token = (await adminApi.storageState()).cookies.find((c) => c.name === "claimai_session")!.value;
  await page.context().addCookies([{ name: "claimai_session", value: token, domain: new URL(baseURL!).hostname, path: "/" }]);
  await page.goto("/app/settings/users");
  page.once("dialog", (d) => d.accept());
  const row = page.locator("div.flex.items-center.justify-between").filter({ hasText: `e2e-rf-agent-${suffix}@example.invalid` });
  await row.getByRole("button", { name: "Deaktivieren" }).click();
  await expect(page.getByText("Zugang deaktiviert.")).toBeVisible();
  await expect(row.getByText("Deaktiviert")).toBeVisible();

  expect((await agentApi.get("/api/v1/claims")).status()).toBe(401);
  // A new session does not help either: the membership is disabled.
  expect((await (await clientForUser(baseURL, prisma, agent)).get("/api/v1/claims")).status()).toBe(403);
  // Admins cannot deactivate themselves; other tenants cannot reach this member.
  expect((await adminApi.patch(`/api/v1/tenant/users/${admin}/status`, { data: { active: false } })).status()).toBe(409);
  expect((await (await clientForUser(baseURL, prisma, adminB)).patch(`/api/v1/tenant/users/${agent}/status`, { data: { active: true } })).status()).toBe(409);
  // Only admins manage access.
  expect((await (await clientForUser(baseURL, prisma, viewer)).patch(`/api/v1/tenant/users/${agent}/status`, { data: { active: true } })).status()).toBe(403);

  expect((await adminApi.patch(`/api/v1/tenant/users/${agent}/status`, { data: { active: true } })).status()).toBe(200);
  expect((await (await clientForUser(baseURL, prisma, agent)).get("/api/v1/claims")).status()).toBe(200);
});
