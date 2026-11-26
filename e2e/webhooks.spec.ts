import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import { PrismaClient, type Role } from "@prisma/client";
import crypto from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { clientForUser } from "./helpers";

const prisma = new PrismaClient();

/**
 * Outgoing webhooks through the whole chain: settings page and API, the
 * claim change that triggers an event, the background worker, and an HTTP
 * receiver running in this test process. Before this, webhooks could be
 * configured but no event was ever sent.
 */

interface Received {
  headers: http.IncomingHttpHeaders;
  body: string;
  json: { id: string; event: string; createdAt: string; data: Record<string, unknown> };
}

test.describe("Outgoing webhooks", () => {
  test.describe.configure({ mode: "serial" });

  const suffix = crypto.randomUUID().slice(0, 8);
  let tenantId: string;
  let otherTenantId: string;
  const userIds: Record<string, string> = {};
  let admin: APIRequestContext;
  let manager: APIRequestContext;
  let foreignAdmin: APIRequestContext;
  let receiverUrl: string;
  const received: Received[] = [];
  let server: http.Server;
  let webhookId: string;
  let secret: string;

  async function member(key: string, role: Role, tenant: string) {
    const user = await prisma.user.create({
      data: { email: `e2e-wh-${key}-${suffix}@example.invalid`, passwordHash: "unused", emailVerifiedAt: new Date() },
    });
    await prisma.membership.create({ data: { userId: user.id, tenantId: tenant, role, status: "ACTIVE" } });
    userIds[key] = user.id;
    return user.id;
  }

  async function signIn(page: Page, baseURL: string | undefined, who: string) {
    const token = crypto.randomBytes(32).toString("base64url");
    await prisma.session.create({
      data: {
        userId: userIds[who],
        tokenHash: crypto.createHash("sha256").update(token).digest("hex"),
        expiresAt: new Date(Date.now() + 3600_000),
        mfaVerified: false,
      },
    });
    const domain = new URL(baseURL ?? "http://localhost:3000").hostname;
    await page.context().addCookies([{ name: "claimai_session", value: token, domain, path: "/" }]);
  }

  /** Waits until the receiver has an event of this kind, as the worker delivers asynchronously. */
  async function waitFor(event: string, predicate: (r: Received) => boolean = () => true): Promise<Received> {
    let found: Received | undefined;
    await expect
      .poll(() => (found = received.find((r) => r.json.event === event && predicate(r))), { timeout: 20_000 })
      .toBeTruthy();
    return found!;
  }

  function verifySignature(r: Received) {
    const [, t, v1] = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(String(r.headers["x-claimai-signature"])) ?? [];
    const expected = crypto.createHmac("sha256", secret).update(`${t}.${r.body}`).digest("hex");
    return Boolean(v1) && crypto.timingSafeEqual(Buffer.from(v1), Buffer.from(expected));
  }

  test.beforeAll(async ({ baseURL }) => {
    server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        const body = Buffer.concat(chunks).toString("utf-8");
        received.push({ headers: req.headers, body, json: JSON.parse(body) });
        res.end("ok");
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    receiverUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/claimai`;

    tenantId = (await prisma.tenant.create({ data: { name: `E2E WH ${suffix}`, slug: `e2e-wh-${suffix}` } })).id;
    otherTenantId = (await prisma.tenant.create({ data: { name: `E2E WH B ${suffix}`, slug: `e2e-wh-b-${suffix}` } })).id;
    admin = await clientForUser(baseURL, prisma, await member("admin", "TENANT_ADMIN", tenantId));
    manager = await clientForUser(baseURL, prisma, await member("manager", "MANAGER", tenantId));
    foreignAdmin = await clientForUser(baseURL, prisma, await member("foreignAdmin", "TENANT_ADMIN", otherTenantId));
  });

  test.afterAll(async () => {
    const tenants = [tenantId, otherTenantId];
    const users = Object.values(userIds);
    await prisma.auditLog.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.notification.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.claimStatusHistory.deleteMany({ where: { claim: { tenantId: { in: tenants } } } });
    await prisma.claim.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.customer.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.session.deleteMany({ where: { userId: { in: users } } });
    await prisma.membership.deleteMany({ where: { userId: { in: users } } });
    await prisma.user.deleteMany({ where: { id: { in: users } } });
    await prisma.tenant.deleteMany({ where: { id: { in: tenants } } });
    await prisma.$disconnect();
    await new Promise<void>((r) => server.close(() => r()));
  });

  test("a tenant admin creates a webhook in the settings, sees the secret once, and a test event arrives signed", async ({ page, baseURL }) => {
    await signIn(page, baseURL, "admin");
    await page.goto("/app/settings/webhooks");
    await page.getByLabel("Ziel-URL").fill(receiverUrl);
    await page.getByLabel("Status eines Falls geändert").check();
    await page.getByRole("button", { name: "Erstellen" }).click();

    secret = (await page.getByTestId("webhook-secret").textContent())!.trim();
    expect(secret.length).toBeGreaterThan(20);
    const stored = await prisma.webhook.findFirstOrThrow({ where: { tenantId } });
    webhookId = stored.id;
    expect(stored.events.sort()).toEqual(["claim.created", "claim.status_changed"]);

    await page.getByRole("button", { name: "Test senden" }).click();
    const ping = await waitFor("webhook.test");
    expect(verifySignature(ping)).toBe(true);
    expect(ping.headers["x-claimai-delivery"]).toBe(ping.json.id);

    // The delivery log on the page shows it as delivered.
    await expect(page.getByTestId(`deliveries-${webhookId}`).getByText("Zugestellt").first()).toBeVisible({ timeout: 15_000 });
  });

  test("a status change made through the API reaches the receiver — with no personal data", async () => {
    const customer = await prisma.customer.create({
      data: { tenantId, firstName: "Erika", lastName: "Muster", email: `erika-${suffix}@example.invalid` },
    });
    const claim = await prisma.claim.create({
      data: {
        tenantId,
        customerId: customer.id,
        claimNumber: `E2E-WH-${suffix}`,
        claimType: "Hausrat",
        description: "Wasserschaden bei Erika Muster",
        incidentDate: new Date(),
        status: "MANUAL_REVIEW",
      },
    });

    const res = await manager.patch(`/api/v1/claims/${claim.id}`, { data: { action: "TRANSITION_STATUS", toStatus: "APPROVED" } });
    expect(res.status()).toBe(200);

    const event = await waitFor("claim.status_changed", (r) => (r.json.data.claim as { id: string }).id === claim.id);
    expect(verifySignature(event)).toBe(true);
    expect(event.json.data).toEqual({
      claim: { id: claim.id, number: claim.claimNumber, status: "APPROVED" },
      previousStatus: "MANUAL_REVIEW",
    });
    expect(event.body).not.toMatch(/Erika|Muster|Wasserschaden/);
  });

  test("the delivery log lists what was sent, for this tenant only", async () => {
    const own = await admin.get(`/api/v1/tenant/webhooks/${webhookId}/deliveries`);
    expect(own.status()).toBe(200);
    const { deliveries } = await own.json();
    expect(deliveries.map((d: { event: string }) => d.event)).toEqual(expect.arrayContaining(["webhook.test", "claim.status_changed"]));
    expect(deliveries.every((d: { status: string }) => d.status === "DELIVERED")).toBe(true);

    expect((await foreignAdmin.get(`/api/v1/tenant/webhooks/${webhookId}/deliveries`)).status()).toBe(404);
    expect((await foreignAdmin.post(`/api/v1/tenant/webhooks/${webhookId}/test`)).status()).toBe(404);
    expect((await foreignAdmin.delete(`/api/v1/tenant/webhooks/${webhookId}`)).status()).toBe(404);
    expect(await prisma.webhook.count({ where: { id: webhookId } })).toBe(1);
  });

  test("only tenant admins manage webhooks", async () => {
    expect((await manager.get("/api/v1/tenant/webhooks")).status()).toBe(403);
    expect((await manager.post(`/api/v1/tenant/webhooks/${webhookId}/test`)).status()).toBe(403);
  });

  test("an internal address is refused when the webhook is created", async () => {
    for (const url of ["http://169.254.169.254/latest/meta-data", "http://10.0.0.8/hook", "https://user:pw@example.com/hook"]) {
      const res = await admin.post("/api/v1/tenant/webhooks", { data: { url, events: ["claim.created"] } });
      expect(res.status(), url).toBe(400);
      expect((await res.json()).error.code).toBe("WEBHOOK_URL_NOT_ALLOWED");
    }
  });
});
