import { describe, it, expect, beforeAll, afterAll } from "vitest";
import crypto from "node:crypto";
import { prisma } from "@/lib/prisma";
import {
  createClaim,
  transitionClaimStatus,
  reopenClaim,
  setClaimReserve,
  setClaimApprovedAmount,
  markClaimPaid,
} from "@/services/claim-service";
import { listAuditLogs } from "@/services/audit-service";
import { ForbiddenError } from "@/server/tenant-context";
import { SettlementValidationError } from "@/domain/settlement";
import { closeAllQueues } from "@/jobs/queue";

/**
 * Recording the outcome of a claim: reserve, agreed payout, excess and the
 * settlement states. ClaimAI books what the insurer decided — it never
 * moves money, so there is no payment execution anywhere in here.
 */
describe("Claim settlement (integration)", () => {
  const suffix = crypto.randomUUID().slice(0, 8);
  let tenantId: string;
  let managerId: string;
  let agentId: string;

  const manager = () => ({ userId: managerId, role: "MANAGER" as const });
  const agent = () => ({ userId: agentId, role: "CLAIMS_AGENT" as const });

  async function claimAt(status: "MANUAL_REVIEW" | "APPROVED" | "SETTLEMENT") {
    const { claim } = await createClaim(
      tenantId,
      {
        firstName: "Regu",
        lastName: "Lierung",
        email: `settle-${crypto.randomUUID()}@example.invalid`,
        claimType: "Fahrzeug",
        incidentDate: new Date().toISOString(),
        description: "Ein Fall zur Prüfung der Schadenregulierung.",
        amountCents: 2_000_00,
      },
      { source: "API" },
    );
    const path: Array<"PROCESSING" | "MANUAL_REVIEW" | "APPROVED" | "SETTLEMENT"> =
      status === "MANUAL_REVIEW"
        ? ["PROCESSING", "MANUAL_REVIEW"]
        : status === "APPROVED"
          ? ["PROCESSING", "MANUAL_REVIEW", "APPROVED"]
          : ["PROCESSING", "MANUAL_REVIEW", "APPROVED", "SETTLEMENT"];
    for (const step of path) {
      await transitionClaimStatus(tenantId, claim.id, step, { reason: null, actorUserId: managerId });
    }
    return prisma.claim.findUniqueOrThrow({ where: { id: claim.id } });
  }

  beforeAll(async () => {
    const tenant = await prisma.tenant.create({ data: { name: `Settle ${suffix}`, slug: `settle-${suffix}` } });
    tenantId = tenant.id;
    const m = await prisma.user.create({
      data: { email: `smgr-${suffix}@example.invalid`, passwordHash: "unused", emailVerifiedAt: new Date() },
    });
    managerId = m.id;
    await prisma.membership.create({ data: { userId: m.id, tenantId, role: "MANAGER", status: "ACTIVE" } });
    const a = await prisma.user.create({
      data: { email: `sagt-${suffix}@example.invalid`, passwordHash: "unused", emailVerifiedAt: new Date() },
    });
    agentId = a.id;
    await prisma.membership.create({ data: { userId: a.id, tenantId, role: "CLAIMS_AGENT", status: "ACTIVE" } });
  });

  afterAll(async () => {
    await prisma.notification.deleteMany({ where: { tenantId } });
    await prisma.auditLog.deleteMany({ where: { tenantId } });
    await prisma.claimStatusHistory.deleteMany({ where: { claim: { tenantId } } });
    await prisma.claim.deleteMany({ where: { tenantId } });
    await prisma.customer.deleteMany({ where: { tenantId } });
    await prisma.membership.deleteMany({ where: { userId: { in: [managerId, agentId] } } });
    await prisma.user.deleteMany({ where: { id: { in: [managerId, agentId] } } });
    await prisma.tenant.deleteMany({ where: { id: tenantId } });
    await closeAllQueues();
    await prisma.$disconnect();
  });

  it("walks the full settlement path and records every figure", async () => {
    const claim = await claimAt("MANUAL_REVIEW");

    const withReserve = await setClaimReserve(tenantId, claim.id, agent(), 1_500_00);
    expect(withReserve.reserveAmountCents).toBe(1_500_00);

    await transitionClaimStatus(tenantId, claim.id, "APPROVED", { reason: null, actorUserId: managerId });
    const approved = await setClaimApprovedAmount(tenantId, claim.id, manager(), {
      approvedAmountCents: 1_200_00,
      deductibleCents: 200_00,
    });
    expect(approved.approvedAmountCents).toBe(1_200_00);
    expect(approved.deductibleCents).toBe(200_00);
    // One currency for the whole claim — no per-amount currency exists.
    expect(approved.currency).toBe("CHF");

    await transitionClaimStatus(tenantId, claim.id, "SETTLEMENT", { reason: null, actorUserId: managerId });
    const paid = await markClaimPaid(tenantId, claim.id, manager());
    expect(paid.status).toBe("PAID");

    const closed = await transitionClaimStatus(tenantId, claim.id, "CLOSED", { reason: null, actorUserId: managerId });
    expect(closed.status).toBe("CLOSED");
    expect(closed.approvedAmountCents).toBe(1_200_00);
  });

  it("lets a claims agent set the reserve but never the payout", async () => {
    const claim = await claimAt("APPROVED");

    await expect(setClaimReserve(tenantId, claim.id, agent(), 900_00)).resolves.toBeTruthy();
    await expect(
      setClaimApprovedAmount(tenantId, claim.id, agent(), { approvedAmountCents: 900_00 }),
    ).rejects.toThrow(ForbiddenError);
    await expect(markClaimPaid(tenantId, claim.id, agent())).rejects.toThrow(ForbiddenError);

    const untouched = await prisma.claim.findUniqueOrThrow({ where: { id: claim.id } });
    expect(untouched.approvedAmountCents).toBeNull();
  });

  it("refuses an approved amount before the claim is approved", async () => {
    const claim = await claimAt("MANUAL_REVIEW");
    await expect(
      setClaimApprovedAmount(tenantId, claim.id, manager(), { approvedAmountCents: 500_00 }),
    ).rejects.toThrow(SettlementValidationError);
  });

  it("refuses an excess larger than the agreed payout", async () => {
    const claim = await claimAt("APPROVED");
    await expect(
      setClaimApprovedAmount(tenantId, claim.id, manager(), { approvedAmountCents: 300_00, deductibleCents: 400_00 }),
    ).rejects.toThrow(SettlementValidationError);
  });

  it("refuses to mark a claim paid before an amount was agreed", async () => {
    const claim = await claimAt("SETTLEMENT");
    await expect(markClaimPaid(tenantId, claim.id, manager())).rejects.toThrow(SettlementValidationError);
  });

  it("allows closing an approved claim directly when there is nothing to pay", async () => {
    const claim = await claimAt("APPROVED");
    const closed = await transitionClaimStatus(tenantId, claim.id, "CLOSED", { reason: null, actorUserId: managerId });
    expect(closed.status).toBe("CLOSED");
  });

  it("audits each settlement step with its figures", async () => {
    const claim = await claimAt("APPROVED");
    await setClaimReserve(tenantId, claim.id, manager(), 700_00);
    await setClaimApprovedAmount(tenantId, claim.id, manager(), { approvedAmountCents: 600_00, deductibleCents: 100_00 });
    await transitionClaimStatus(tenantId, claim.id, "SETTLEMENT", { reason: null, actorUserId: managerId });
    await markClaimPaid(tenantId, claim.id, manager());

    const trail = await listAuditLogs({ tenantId, claimId: claim.id, pageSize: 100 });
    const actions = trail.items.map((e) => e.action);
    expect(actions).toContain("CLAIM_RESERVE_SET");
    expect(actions).toContain("CLAIM_AMOUNT_APPROVED");
    expect(actions).toContain("CLAIM_MARKED_PAID");

    const approvedEntry = trail.items.find((e) => e.action === "CLAIM_AMOUNT_APPROVED");
    expect(approvedEntry?.metadata).toMatchObject({ approvedAmountCents: 600_00, netPayableCents: 500_00, currency: "CHF" });
  });

  it("keeps the settlement figures when a paid claim is reopened", async () => {
    const claim = await claimAt("APPROVED");
    await setClaimApprovedAmount(tenantId, claim.id, manager(), { approvedAmountCents: 800_00, deductibleCents: 50_00 });
    await transitionClaimStatus(tenantId, claim.id, "SETTLEMENT", { reason: null, actorUserId: managerId });
    await markClaimPaid(tenantId, claim.id, manager());
    await transitionClaimStatus(tenantId, claim.id, "CLOSED", { reason: null, actorUserId: managerId });

    const reopened = await reopenClaim(tenantId, claim.id, manager(), "Regressforderung gegen Dritte.");

    // The figures are the record of what was decided and paid at the time;
    // changing them requires a fresh approval, so the reopen leaves them be.
    expect(reopened.status).toBe("MANUAL_REVIEW");
    expect(reopened.approvedAmountCents).toBe(800_00);
    expect(reopened.deductibleCents).toBe(50_00);
    expect(reopened.closedAt).toBeNull();
  });

  it("refuses settlement operations across a tenant boundary", async () => {
    const claim = await claimAt("APPROVED");
    const other = await prisma.tenant.create({ data: { name: `Other ${suffix}`, slug: `other-settle-${suffix}` } });
    try {
      await expect(
        setClaimApprovedAmount(other.id, claim.id, { userId: managerId, role: "TENANT_ADMIN" }, { approvedAmountCents: 1 }),
      ).rejects.toThrow(ForbiddenError);
      await expect(setClaimReserve(other.id, claim.id, { userId: managerId, role: "TENANT_ADMIN" }, 1)).rejects.toThrow(
        ForbiddenError,
      );
      const untouched = await prisma.claim.findUniqueOrThrow({ where: { id: claim.id } });
      expect(untouched.approvedAmountCents).toBeNull();
    } finally {
      await prisma.tenant.deleteMany({ where: { id: other.id } });
    }
  });
});
