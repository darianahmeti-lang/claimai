import { test, expect, type APIRequestContext } from "@playwright/test";
import { PrismaClient, type ClaimStatus, type Role } from "@prisma/client";
import crypto from "node:crypto";
import { clientForUser } from "./helpers";

const prisma = new PrismaClient();

/**
 * Status changes and settlement actions by role, through direct calls to
 * PATCH /api/v1/claims/:id — the way any client could send them, not only
 * the buttons the claim screen happens to show.
 *
 * Before this was fixed, a claims agent could approve, reject, close and
 * mark a claim paid through the generic TRANSITION_STATUS action, PAID was
 * reachable without an approved amount, and refused status changes came
 * back as HTTP 500. Every refusal below also checks the claim afterwards:
 * a refused request must leave status and amounts exactly as they were.
 */
test.describe("Claim status changes by role", () => {
  const suffix = crypto.randomUUID().slice(0, 8);
  let tenantId: string;
  let foreignTenantId: string;
  let customerId: string;
  const userIds: Record<string, string> = {};
  let agent: APIRequestContext;
  let manager: APIRequestContext;
  let foreignManager: APIRequestContext;
  let seq = 0;

  async function member(key: string, role: Role, tenant: string) {
    const user = await prisma.user.create({
      data: { email: `e2e-az-${key}-${suffix}@example.invalid`, passwordHash: "unused", emailVerifiedAt: new Date() },
    });
    await prisma.membership.create({ data: { userId: user.id, tenantId: tenant, role, status: "ACTIVE" } });
    userIds[key] = user.id;
    return user.id;
  }

  async function claimAt(status: ClaimStatus, extra: { approvedAmountCents?: number } = {}) {
    return prisma.claim.create({
      data: {
        tenantId,
        claimNumber: `E2E-AZ-${suffix}-${++seq}`,
        customerId,
        claimType: "Fahrzeug",
        description: "Synthetischer Fall für den Berechtigungstest.",
        incidentDate: new Date(),
        status,
        ...extra,
      },
    });
  }

  async function patch(client: APIRequestContext, claimId: string, data: Record<string, unknown>) {
    const res = await client.patch(`/api/v1/claims/${claimId}`, { data });
    const body = await res.json().catch(() => ({}));
    return { status: res.status(), body };
  }

  async function expectUnchanged(claimId: string, status: ClaimStatus, approvedAmountCents: number | null = null) {
    const claim = await prisma.claim.findUniqueOrThrow({ where: { id: claimId } });
    expect(claim.status).toBe(status);
    expect(claim.approvedAmountCents).toBe(approvedAmountCents);
  }

  test.beforeAll(async ({ baseURL }) => {
    tenantId = (await prisma.tenant.create({ data: { name: `E2E Authz ${suffix}`, slug: `e2e-az-${suffix}` } })).id;
    foreignTenantId = (await prisma.tenant.create({ data: { name: `E2E Authz B ${suffix}`, slug: `e2e-az-b-${suffix}` } })).id;
    customerId = (
      await prisma.customer.create({
        data: { tenantId, firstName: "Test", lastName: "Kunde", email: `e2e-az-c-${suffix}@example.invalid` },
      })
    ).id;
    agent = await clientForUser(baseURL, prisma, await member("agent", "CLAIMS_AGENT", tenantId));
    manager = await clientForUser(baseURL, prisma, await member("manager", "MANAGER", tenantId));
    foreignManager = await clientForUser(baseURL, prisma, await member("foreignManager", "MANAGER", foreignTenantId));
  });

  test.afterAll(async () => {
    const tenants = [tenantId, foreignTenantId];
    const users = Object.values(userIds);
    await prisma.notification.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.auditLog.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.claimStatusHistory.deleteMany({ where: { claim: { tenantId: { in: tenants } } } });
    await prisma.claim.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.customer.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.session.deleteMany({ where: { userId: { in: users } } });
    await prisma.membership.deleteMany({ where: { userId: { in: users } } });
    await prisma.user.deleteMany({ where: { id: { in: users } } });
    await prisma.tenant.deleteMany({ where: { id: { in: tenants } } });
    await prisma.$disconnect();
  });

  test.describe("a claims agent is refused management decisions", () => {
    test("1 · MANUAL_REVIEW -> APPROVED is refused with 403", async () => {
      const claim = await claimAt("MANUAL_REVIEW");
      const r = await patch(agent, claim.id, { action: "TRANSITION_STATUS", toStatus: "APPROVED" });
      expect(r.status).toBe(403);
      expect(r.body.error.code).toBe("STATUS_TRANSITION_FORBIDDEN");
      expect(r.body.error.message).toBe("Den Status «Genehmigt» dürfen nur Manager und Tenant-Admins setzen.");
      await expectUnchanged(claim.id, "MANUAL_REVIEW");
    });

    test("2 · MANUAL_REVIEW -> REJECTED is refused with 403, justification or not", async () => {
      const claim = await claimAt("MANUAL_REVIEW");
      const r = await patch(agent, claim.id, { action: "TRANSITION_STATUS", toStatus: "REJECTED", reason: "Keine Deckung." });
      expect(r.status).toBe(403);
      expect(r.body.error.code).toBe("STATUS_TRANSITION_FORBIDDEN");
      await expectUnchanged(claim.id, "MANUAL_REVIEW");
    });

    test("3 · a direct change to PAID is refused with 403", async () => {
      const claim = await claimAt("SETTLEMENT", { approvedAmountCents: 1_000_00 });
      const r = await patch(agent, claim.id, { action: "TRANSITION_STATUS", toStatus: "PAID" });
      expect(r.status).toBe(403);
      await expectUnchanged(claim.id, "SETTLEMENT", 1_000_00);
    });

    test("4 · SET_APPROVED_AMOUNT is refused with 403 and nothing is saved", async () => {
      const claim = await claimAt("APPROVED");
      const r = await patch(agent, claim.id, { action: "SET_APPROVED_AMOUNT", approvedAmountCents: 5_000_00 });
      expect(r.status).toBe(403);
      expect(r.body.error.code).toBe("FORBIDDEN");
      expect(r.body.error.message).toContain("Managern und Tenant-Admins vorbehalten");
      await expectUnchanged(claim.id, "APPROVED");
    });

    test("5 · MARK_PAID is refused with 403", async () => {
      const claim = await claimAt("SETTLEMENT", { approvedAmountCents: 1_000_00 });
      const r = await patch(agent, claim.id, { action: "MARK_PAID" });
      expect(r.status).toBe(403);
      await expectUnchanged(claim.id, "SETTLEMENT", 1_000_00);
    });

    test("6 · reopening a closed claim is refused with 403 — through REOPEN and through a plain status change", async () => {
      const claim = await claimAt("CLOSED");
      const viaAction = await patch(agent, claim.id, { action: "REOPEN", reason: "Neues Gutachten." });
      expect(viaAction.status).toBe(403);
      const viaStatus = await patch(agent, claim.id, {
        action: "TRANSITION_STATUS",
        toStatus: "MANUAL_REVIEW",
        reason: "Neues Gutachten.",
      });
      expect(viaStatus.status).toBe(403);
      await expectUnchanged(claim.id, "CLOSED");
    });

    test("closing and archiving are refused too", async () => {
      const approved = await claimAt("APPROVED");
      expect((await patch(agent, approved.id, { action: "TRANSITION_STATUS", toStatus: "CLOSED" })).status).toBe(403);
      await expectUnchanged(approved.id, "APPROVED");

      const closed = await claimAt("CLOSED");
      const r = await patch(agent, closed.id, { action: "TRANSITION_STATUS", toStatus: "ARCHIVED", reason: "Frist." });
      expect(r.status).toBe(403);
      await expectUnchanged(closed.id, "CLOSED");
    });
  });

  test("7 · a claims agent still makes handling steps and saves reserves", async () => {
    const claim = await claimAt("MANUAL_REVIEW");
    const out = await patch(agent, claim.id, { action: "TRANSITION_STATUS", toStatus: "NEEDS_INFORMATION", reason: "Fotos fehlen." });
    expect(out.status).toBe(200);
    expect(out.body.claim.status).toBe("NEEDS_INFORMATION");

    const back = await patch(agent, claim.id, { action: "TRANSITION_STATUS", toStatus: "MANUAL_REVIEW" });
    expect(back.status).toBe(200);
    expect(back.body.claim.status).toBe("MANUAL_REVIEW");

    const reserve = await patch(agent, claim.id, { action: "SET_RESERVE", reserveAmountCents: 2_500_00 });
    expect(reserve.status).toBe(200);
    expect(reserve.body.claim.reserveAmountCents).toBe(2_500_00);

    const audited = await prisma.auditLog.count({ where: { targetId: claim.id, action: "CLAIM_STATUS_CHANGED" } });
    expect(audited).toBe(2);
  });

  test("8 · a manager approves a claim in manual review, and the change is audited", async () => {
    const claim = await claimAt("MANUAL_REVIEW");
    const r = await patch(manager, claim.id, { action: "TRANSITION_STATUS", toStatus: "APPROVED" });
    expect(r.status).toBe(200);
    expect(r.body.claim.status).toBe("APPROVED");
    const audit = await prisma.auditLog.findFirst({ where: { targetId: claim.id, action: "CLAIM_STATUS_CHANGED" } });
    expect(audit?.actorUserId).toBe(userIds.manager);
  });

  test("9 · a manager saves an approved amount, then marks the claim paid through MARK_PAID", async () => {
    const claim = await claimAt("APPROVED");
    const amount = await patch(manager, claim.id, { action: "SET_APPROVED_AMOUNT", approvedAmountCents: 4_000_00 });
    expect(amount.status).toBe(200);
    expect(amount.body.claim.approvedAmountCents).toBe(4_000_00);

    expect((await patch(manager, claim.id, { action: "TRANSITION_STATUS", toStatus: "SETTLEMENT" })).status).toBe(200);

    // PAID is not reachable as a plain status change, even for a manager:
    // only MARK_PAID checks that an approved amount exists.
    const direct = await patch(manager, claim.id, { action: "TRANSITION_STATUS", toStatus: "PAID" });
    expect(direct.status).toBe(400);
    expect(direct.body.error.code).toBe("USE_MARK_PAID_ACTION");
    await expectUnchanged(claim.id, "SETTLEMENT", 4_000_00);

    const paid = await patch(manager, claim.id, { action: "MARK_PAID" });
    expect(paid.status).toBe(200);
    expect(paid.body.claim.status).toBe("PAID");
    expect(await prisma.auditLog.count({ where: { targetId: claim.id, action: "CLAIM_MARKED_PAID" } })).toBe(1);
  });

  test("10 · an invalid status transition is answered with 409, not 500", async () => {
    const claim = await claimAt("NEEDS_INFORMATION");
    const r = await patch(manager, claim.id, { action: "TRANSITION_STATUS", toStatus: "APPROVED" });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe("INVALID_STATUS_TRANSITION");
    expect(r.body.error.message).toBe("Der Statuswechsel von «Info benötigt» nach «Genehmigt» ist nicht zulässig.");
    expect(r.body.error.requestId).toBeTruthy();
    await expectUnchanged(claim.id, "NEEDS_INFORMATION");

    // The reported case: the same change by a claims agent. It used to be a
    // 500; the agent may not approve at all, so the answer is 403.
    const reported = await patch(agent, claim.id, { action: "TRANSITION_STATUS", toStatus: "APPROVED" });
    expect(reported.status).toBe(403);
    expect(reported.body.error.message).not.toBe("Ein interner Fehler ist aufgetreten.");
    await expectUnchanged(claim.id, "NEEDS_INFORMATION");
  });

  test("11 · a missing justification is answered with 400", async () => {
    const claim = await claimAt("MANUAL_REVIEW");
    const r = await patch(agent, claim.id, { action: "TRANSITION_STATUS", toStatus: "NEEDS_INFORMATION" });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe("REASON_REQUIRED");
    expect(r.body.error.message).toContain("Begründung erforderlich");

    const rejection = await patch(manager, claim.id, { action: "TRANSITION_STATUS", toStatus: "REJECTED" });
    expect(rejection.status).toBe(400);
    await expectUnchanged(claim.id, "MANUAL_REVIEW");
  });

  test("a settlement amount in the wrong status is answered with 409, not 500", async () => {
    const claim = await claimAt("MANUAL_REVIEW");
    const r = await patch(manager, claim.id, { action: "SET_APPROVED_AMOUNT", approvedAmountCents: 1_000_00 });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe("APPROVED_AMOUNT_NOT_ALLOWED_IN_STATUS");
    await expectUnchanged(claim.id, "MANUAL_REVIEW");
  });

  test("13 · a manager of another tenant cannot change the claim, and learns nothing about it", async () => {
    const claim = await claimAt("MANUAL_REVIEW");
    for (const data of [
      { action: "TRANSITION_STATUS", toStatus: "APPROVED" },
      { action: "SET_APPROVED_AMOUNT", approvedAmountCents: 1_000_00 },
      { action: "SET_RESERVE", reserveAmountCents: 1_000_00 },
    ]) {
      const r = await patch(foreignManager, claim.id, data);
      expect(r.status).toBe(403);
      expect(r.body.error.message).toBe("Sie sind für diese Aktion nicht berechtigt.");
      expect(JSON.stringify(r.body)).not.toContain("tenant");
    }
    const after = await prisma.claim.findUniqueOrThrow({ where: { id: claim.id } });
    expect(after.status).toBe("MANUAL_REVIEW");
    expect(after.approvedAmountCents).toBeNull();
    expect(after.reserveAmountCents).toBeNull();
  });

  test.describe("refused attempts are written to the audit log", () => {
    async function denials(where: { tenantId: string; targetId: string; actorUserId: string }) {
      return prisma.auditLog.findMany({ where: { ...where, action: "ACCESS_DENIED" }, orderBy: { createdAt: "asc" } });
    }

    test("an agent's refused approval records who tried which transition on which claim", async () => {
      const claim = await claimAt("MANUAL_REVIEW");
      expect((await patch(agent, claim.id, { action: "TRANSITION_STATUS", toStatus: "APPROVED" })).status).toBe(403);

      const entries = await denials({ tenantId, targetId: claim.id, actorUserId: userIds.agent });
      expect(entries).toHaveLength(1);
      expect(entries[0].result).toBe("FAILURE");
      expect(entries[0].targetType).toBe("Claim");
      expect(entries[0].metadata).toMatchObject({ attemptedAction: "TRANSITION_STATUS", from: "MANUAL_REVIEW", to: "APPROVED" });
    });

    test("refused payout actions are recorded as well", async () => {
      const approved = await claimAt("APPROVED");
      expect((await patch(agent, approved.id, { action: "SET_APPROVED_AMOUNT", approvedAmountCents: 5_000_00 })).status).toBe(403);
      const settling = await claimAt("SETTLEMENT", { approvedAmountCents: 1_000_00 });
      expect((await patch(agent, settling.id, { action: "MARK_PAID" })).status).toBe(403);

      const [amount] = await denials({ tenantId, targetId: approved.id, actorUserId: userIds.agent });
      const [paid] = await denials({ tenantId, targetId: settling.id, actorUserId: userIds.agent });
      expect(amount.metadata).toMatchObject({ attemptedAction: "SET_APPROVED_AMOUNT" });
      expect(paid.metadata).toMatchObject({ attemptedAction: "MARK_PAID" });
    });

    test("the refusal shows in the claim's own audit trail", async () => {
      const claim = await claimAt("MANUAL_REVIEW");
      await patch(agent, claim.id, { action: "TRANSITION_STATUS", toStatus: "REJECTED", reason: "Kein Versicherungsschutz." });

      const res = await manager.get(`/api/v1/claims/${claim.id}/audit`);
      expect(res.status()).toBe(200);
      const { items } = (await res.json()) as { items: { action: string; result: string }[] };
      expect(items).toContainEqual(expect.objectContaining({ action: "ACCESS_DENIED", result: "FAILURE" }));
    });

    test("a probe at another tenant's claim is logged in the prober's tenant, never in the claim's", async () => {
      const claim = await claimAt("MANUAL_REVIEW");
      expect((await patch(foreignManager, claim.id, { action: "TRANSITION_STATUS", toStatus: "APPROVED" })).status).toBe(403);

      expect(await denials({ tenantId: foreignTenantId, targetId: claim.id, actorUserId: userIds.foreignManager })).toHaveLength(1);
      expect(await prisma.auditLog.count({ where: { tenantId, targetId: claim.id, action: "ACCESS_DENIED" } })).toBe(0);
    });

    test("business-rule refusals are not access denials", async () => {
      const waiting = await claimAt("NEEDS_INFORMATION");
      expect((await patch(manager, waiting.id, { action: "TRANSITION_STATUS", toStatus: "APPROVED" })).status).toBe(409);
      const review = await claimAt("MANUAL_REVIEW");
      expect((await patch(manager, review.id, { action: "TRANSITION_STATUS", toStatus: "REJECTED" })).status).toBe(400);

      expect(
        await prisma.auditLog.count({ where: { action: "ACCESS_DENIED", targetId: { in: [waiting.id, review.id] } } }),
      ).toBe(0);
    });
  });

  test("an unauthenticated request is answered with 401", async ({ playwright, baseURL }) => {
    const claim = await claimAt("MANUAL_REVIEW");
    const anon = await playwright.request.newContext({ baseURL });
    await anon.get("/login");
    const csrf = (await anon.storageState()).cookies.find((c) => c.name === "claimai_csrf")?.value ?? "";
    const res = await anon.patch(`/api/v1/claims/${claim.id}`, {
      data: { action: "TRANSITION_STATUS", toStatus: "APPROVED" },
      headers: { "x-csrf-token": csrf },
    });
    expect(res.status()).toBe(401);
    expect((await res.json()).error.code).toBe("UNAUTHORIZED");
    await expectUnchanged(claim.id, "MANUAL_REVIEW");
  });

  test.describe("the claim screen", () => {
    async function openAs(page: import("@playwright/test").Page, baseURL: string | undefined, who: string, claimId: string) {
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
      await page.goto(`/app/claims/${claimId}`);
      await expect(page.getByText("Bearbeitung", { exact: true })).toBeVisible();
    }

    test("offers a claims agent only handling steps and no payout controls", async ({ page, baseURL }) => {
      const claim = await claimAt("MANUAL_REVIEW");
      await openAs(page, baseURL, "agent", claim.id);

      await expect(page.getByRole("button", { name: "Info benötigt" })).toBeVisible();
      for (const name of ["Genehmigt", "Abgelehnt", "Bezahlt", "Abgeschlossen", "Archiviert", "In Regulierung"]) {
        await expect(page.getByRole("button", { name, exact: true })).toHaveCount(0);
      }
      await expect(page.getByRole("button", { name: "Betrag genehmigen" })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Als bezahlt markieren" })).toHaveCount(0);
      await expect(page.getByText(/Managern und Tenant-Admins vorbehalten/).first()).toBeVisible();
    });

    test("offers a manager the decision and the payout controls", async ({ page, baseURL }) => {
      const review = await claimAt("MANUAL_REVIEW");
      await openAs(page, baseURL, "manager", review.id);
      await expect(page.getByRole("button", { name: "Genehmigt", exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: "Abgelehnt", exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: "Betrag genehmigen" })).toBeVisible();

      const settlement = await claimAt("SETTLEMENT", { approvedAmountCents: 1_000_00 });
      await page.goto(`/app/claims/${settlement.id}`);
      await expect(page.getByRole("button", { name: "Als bezahlt markieren" })).toBeVisible();
      // PAID goes through MARK_PAID only — no plain "Bezahlt" status button.
      await expect(page.getByRole("button", { name: "Bezahlt", exact: true })).toHaveCount(0);
    });

    test("shows the API's refusal in plain language instead of an internal error", async ({ page, baseURL }) => {
      const claim = await claimAt("MANUAL_REVIEW");
      await openAs(page, baseURL, "agent", claim.id);
      // A handling step that needs a justification, sent without one.
      await page.getByRole("button", { name: "Info benötigt" }).click();
      await expect(page.getByText(/Begründung erforderlich/)).toBeVisible();
      await expect(page.getByText("Ein interner Fehler ist aufgetreten.")).toHaveCount(0);
      await expectUnchanged(claim.id, "MANUAL_REVIEW");
    });
  });
});
