import { test, expect, request } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import crypto from "node:crypto";

/**
 * Role split on the money and reopen actions, exercised through the real
 * HTTP route rather than the service: handling a claim and committing the
 * insurer to a payout are different levels of authority, and the wiring
 * between the route and the service is what makes that true in practice.
 */
const prisma = new PrismaClient();

test.describe("Settlement and reopen authorization", () => {
  const suffix = crypto.randomUUID().slice(0, 8);
  const ids: { tenantId?: string; agentId?: string; managerId?: string } = {};
  let agentToken: string;
  let managerToken: string;
  let approvedClaimId: string;
  let closedClaimId: string;

  async function session(userId: string) {
    const token = crypto.randomBytes(32).toString("base64url");
    await prisma.session.create({
      data: {
        userId,
        tokenHash: crypto.createHash("sha256").update(token).digest("hex"),
        expiresAt: new Date(Date.now() + 3600_000),
        mfaVerified: false,
      },
    });
    return token;
  }

  test.beforeAll(async () => {
    const tenant = await prisma.tenant.create({ data: { name: `Authz ${suffix}`, slug: `authz-${suffix}` } });
    ids.tenantId = tenant.id;

    const agent = await prisma.user.create({
      data: { email: `authz-agent-${suffix}@example.invalid`, passwordHash: "x", emailVerifiedAt: new Date() },
    });
    ids.agentId = agent.id;
    await prisma.membership.create({ data: { userId: agent.id, tenantId: tenant.id, role: "CLAIMS_AGENT", status: "ACTIVE" } });
    agentToken = await session(agent.id);

    const manager = await prisma.user.create({
      data: { email: `authz-mgr-${suffix}@example.invalid`, passwordHash: "x", emailVerifiedAt: new Date() },
    });
    ids.managerId = manager.id;
    await prisma.membership.create({ data: { userId: manager.id, tenantId: tenant.id, role: "MANAGER", status: "ACTIVE" } });
    managerToken = await session(manager.id);

    const customer = await prisma.customer.create({
      data: { tenantId: tenant.id, firstName: "A", lastName: "B", email: `authz-c-${suffix}@example.invalid` },
    });
    const approved = await prisma.claim.create({
      data: {
        tenantId: tenant.id,
        customerId: customer.id,
        claimNumber: `CL-AUTHZ-${suffix}-1`,
        claimType: "Fahrzeug",
        incidentDate: new Date(),
        description: "Genehmigter Fall für Berechtigungstest.",
        status: "APPROVED",
      },
    });
    approvedClaimId = approved.id;

    const closed = await prisma.claim.create({
      data: {
        tenantId: tenant.id,
        customerId: customer.id,
        claimNumber: `CL-AUTHZ-${suffix}-2`,
        claimType: "Hausrat",
        incidentDate: new Date(),
        description: "Abgeschlossener Fall für Wiedereröffnungstest.",
        status: "CLOSED",
        closedAt: new Date(),
      },
    });
    closedClaimId = closed.id;
  });

  test.afterAll(async () => {
    if (ids.tenantId) {
      await prisma.session.deleteMany({ where: { userId: { in: [ids.agentId!, ids.managerId!] } } });
      await prisma.auditLog.deleteMany({ where: { tenantId: ids.tenantId } });
      await prisma.notification.deleteMany({ where: { tenantId: ids.tenantId } });
      await prisma.claimStatusHistory.deleteMany({ where: { claim: { tenantId: ids.tenantId } } });
      await prisma.claim.deleteMany({ where: { tenantId: ids.tenantId } });
      await prisma.customer.deleteMany({ where: { tenantId: ids.tenantId } });
      await prisma.membership.deleteMany({ where: { tenantId: ids.tenantId } });
      await prisma.user.deleteMany({ where: { id: { in: [ids.agentId!, ids.managerId!] } } });
      await prisma.tenant.deleteMany({ where: { id: ids.tenantId } });
    }
    await prisma.$disconnect();
  });

  async function client(baseURL: string | undefined, token: string) {
    const seed = await request.newContext({ baseURL });
    await seed.get("/login");
    const { cookies } = await seed.storageState();
    const domain = new URL(baseURL ?? "http://localhost:3000").hostname;
    const base = { domain, path: "/", expires: Date.now() / 1000 + 3600, httpOnly: true, secure: false, sameSite: "Lax" as const };
    const csrf = cookies.find((c) => c.name === "claimai_csrf");
    return request.newContext({
      baseURL,
      storageState: {
        cookies: [
          { ...base, name: "claimai_session", value: token },
          ...(csrf ? [{ ...base, name: csrf.name, value: csrf.value }] : []),
        ],
        origins: [],
      },
      extraHTTPHeaders: csrf ? { "x-csrf-token": csrf.value } : {},
    });
  }

  test("a claims agent may set the reserve", async ({ baseURL }) => {
    const ctx = await client(baseURL, agentToken);
    const res = await ctx.patch(`/api/v1/claims/${approvedClaimId}`, {
      data: { action: "SET_RESERVE", reserveAmountCents: 50_000 },
    });
    expect(res.status()).toBe(200);
  });

  test("a claims agent may not approve a payout", async ({ baseURL }) => {
    const ctx = await client(baseURL, agentToken);
    const res = await ctx.patch(`/api/v1/claims/${approvedClaimId}`, {
      data: { action: "SET_APPROVED_AMOUNT", approvedAmountCents: 50_000 },
    });
    expect(res.status()).toBe(403);

    const claim = await prisma.claim.findUniqueOrThrow({ where: { id: approvedClaimId } });
    expect(claim.approvedAmountCents).toBeNull();
  });

  test("a manager may approve a payout", async ({ baseURL }) => {
    const ctx = await client(baseURL, managerToken);
    const res = await ctx.patch(`/api/v1/claims/${approvedClaimId}`, {
      data: { action: "SET_APPROVED_AMOUNT", approvedAmountCents: 40_000, deductibleCents: 5_000 },
    });
    expect(res.status()).toBe(200);

    const claim = await prisma.claim.findUniqueOrThrow({ where: { id: approvedClaimId } });
    expect(claim.approvedAmountCents).toBe(40_000);
    expect(claim.deductibleCents).toBe(5_000);
  });

  test("a claims agent may not reopen a closed claim", async ({ baseURL }) => {
    const ctx = await client(baseURL, agentToken);
    const res = await ctx.patch(`/api/v1/claims/${closedClaimId}`, {
      data: { action: "REOPEN", reason: "Möchte nochmal schauen." },
    });
    expect(res.status()).toBe(403);

    const claim = await prisma.claim.findUniqueOrThrow({ where: { id: closedClaimId } });
    expect(claim.status).toBe("CLOSED");
  });

  test("a reopen without a justification is refused", async ({ baseURL }) => {
    const ctx = await client(baseURL, managerToken);
    const res = await ctx.patch(`/api/v1/claims/${closedClaimId}`, { data: { action: "REOPEN", reason: "  " } });
    // Asserted as 400 rather than just "not ok": a missing justification is
    // a client error, and this check used to pass while the route answered
    // with a 500.
    expect(res.status()).toBe(400);
    expect((await res.json()).error.code).toBe("REASON_REQUIRED");

    const claim = await prisma.claim.findUniqueOrThrow({ where: { id: closedClaimId } });
    expect(claim.status).toBe("CLOSED");
  });

  test("a manager reopens the claim and closedAt is cleared", async ({ baseURL }) => {
    const ctx = await client(baseURL, managerToken);
    const res = await ctx.patch(`/api/v1/claims/${closedClaimId}`, {
      data: { action: "REOPEN", reason: "Neues Gutachten des Sachverständigen." },
    });
    expect(res.status()).toBe(200);

    const claim = await prisma.claim.findUniqueOrThrow({ where: { id: closedClaimId } });
    expect(claim.status).toBe("MANUAL_REVIEW");
    expect(claim.closedAt).toBeNull();
  });
});
