import { describe, it, expect, beforeAll, afterAll } from "vitest";
import crypto from "node:crypto";
import type { ClaimStatus, Role } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  changeClaimStatus,
  transitionClaimStatus,
  APPROVED_AMOUNT_ROLES,
  REOPEN_ROLES,
} from "@/services/claim-service";
import { ForbiddenError } from "@/server/tenant-context";
import {
  ClaimTransitionForbiddenError,
  ClaimTransitionRequiresActionError,
  InvalidClaimTransitionError,
  ClaimTransitionReasonRequiredError,
  DECISION_ROLES,
} from "@/domain/claim-workflow";
import { closeAllQueues } from "@/jobs/queue";

/**
 * Who may change a claim's status, against a real database.
 *
 * The generic status change used to check only the state machine, so a
 * claims agent could approve, reject, close or mark a claim paid. These
 * tests drive the service the PATCH route calls and check that a refused
 * change leaves no trace: same status, no history row, no audit entry.
 */
describe("Claim status changes by role (integration)", () => {
  const suffix = crypto.randomUUID().slice(0, 8);
  let tenantId: string;
  let otherTenantId: string;
  let customerId: string;
  const users: Partial<Record<"agent" | "manager" | "admin" | "foreignManager", string>> = {};
  let seq = 0;

  const actor = (who: keyof typeof users, role: Role) => ({ userId: users[who]!, role });
  const agent = () => actor("agent", "CLAIMS_AGENT");
  const manager = () => actor("manager", "MANAGER");

  async function claimAt(status: ClaimStatus, extra: { approvedAmountCents?: number } = {}) {
    return prisma.claim.create({
      data: {
        tenantId,
        claimNumber: `AZ-${suffix}-${++seq}`,
        customerId,
        claimType: "Fahrzeug",
        description: "Synthetischer Fall für die Berechtigungsprüfung.",
        incidentDate: new Date(),
        status,
        ...extra,
      },
    });
  }

  /** A refused change must leave the claim exactly as it was. */
  async function expectUntouched(claimId: string, status: ClaimStatus) {
    const claim = await prisma.claim.findUniqueOrThrow({ where: { id: claimId } });
    expect(claim.status).toBe(status);
    expect(claim.approvedAmountCents).toBeNull();
    expect(await prisma.claimStatusHistory.count({ where: { claimId } })).toBe(0);
    expect(await prisma.auditLog.count({ where: { targetId: claimId, action: "CLAIM_STATUS_CHANGED" } })).toBe(0);
  }

  async function member(key: keyof typeof users, role: Role, tenant: string) {
    const u = await prisma.user.create({
      data: { email: `az-${key}-${suffix}@example.invalid`, passwordHash: "unused", emailVerifiedAt: new Date() },
    });
    users[key] = u.id;
    await prisma.membership.create({ data: { userId: u.id, tenantId: tenant, role, status: "ACTIVE" } });
  }

  beforeAll(async () => {
    tenantId = (await prisma.tenant.create({ data: { name: `Authz ${suffix}`, slug: `az-${suffix}` } })).id;
    otherTenantId = (await prisma.tenant.create({ data: { name: `Authz B ${suffix}`, slug: `az-b-${suffix}` } })).id;
    customerId = (
      await prisma.customer.create({
        data: { tenantId, firstName: "Test", lastName: "Kunde", email: `az-c-${suffix}@example.invalid` },
      })
    ).id;
    await member("agent", "CLAIMS_AGENT", tenantId);
    await member("manager", "MANAGER", tenantId);
    await member("admin", "TENANT_ADMIN", tenantId);
    await member("foreignManager", "MANAGER", otherTenantId);
  });

  afterAll(async () => {
    const tenants = [tenantId, otherTenantId];
    const userIds = Object.values(users) as string[];
    await prisma.notification.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.auditLog.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.claimStatusHistory.deleteMany({ where: { claim: { tenantId: { in: tenants } } } });
    await prisma.claim.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.customer.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.membership.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.tenant.deleteMany({ where: { id: { in: tenants } } });
    await closeAllQueues();
    await prisma.$disconnect();
  });

  it("uses the same roles for decisions as the existing payout and reopen rules", () => {
    expect([...DECISION_ROLES]).toEqual([...APPROVED_AMOUNT_ROLES]);
    expect([...DECISION_ROLES]).toEqual([...REOPEN_ROLES]);
  });

  describe("a claims agent", () => {
    it.each([
      ["MANUAL_REVIEW", "APPROVED", undefined],
      ["MANUAL_REVIEW", "REJECTED", "Keine Deckung."],
      ["SETTLEMENT", "PAID", undefined],
      ["APPROVED", "SETTLEMENT", undefined],
      ["APPROVED", "CLOSED", undefined],
      ["CLOSED", "ARCHIVED", "Aufbewahrungsfrist."],
      ["CLOSED", "MANUAL_REVIEW", "Neues Gutachten."],
    ] as const)("may not move a claim from %s to %s", async (from, to, reason) => {
      const claim = await claimAt(from);
      await expect(changeClaimStatus(tenantId, claim.id, to, agent(), reason)).rejects.toThrow(
        ClaimTransitionForbiddenError,
      );
      await expectUntouched(claim.id, from);
    });

    it("is refused the reported change NEEDS_INFORMATION -> APPROVED for lack of permission", async () => {
      const claim = await claimAt("NEEDS_INFORMATION");
      await expect(changeClaimStatus(tenantId, claim.id, "APPROVED", agent())).rejects.toThrow(
        ClaimTransitionForbiddenError,
      );
      await expectUntouched(claim.id, "NEEDS_INFORMATION");
    });

    it("still makes handling steps, and they are audited", async () => {
      const claim = await claimAt("MANUAL_REVIEW");
      const updated = await changeClaimStatus(tenantId, claim.id, "NEEDS_INFORMATION", agent(), "Fotos fehlen.");
      expect(updated.status).toBe("NEEDS_INFORMATION");

      const audit = await prisma.auditLog.findFirst({ where: { targetId: claim.id, action: "CLAIM_STATUS_CHANGED" } });
      expect(audit?.actorUserId).toBe(users.agent);
      const history = await prisma.claimStatusHistory.findFirst({ where: { claimId: claim.id } });
      expect(history).toMatchObject({ fromStatus: "MANUAL_REVIEW", toStatus: "NEEDS_INFORMATION", changedById: users.agent });

      const back = await changeClaimStatus(tenantId, claim.id, "MANUAL_REVIEW", agent());
      expect(back.status).toBe("MANUAL_REVIEW");
    });
  });

  describe("a manager or tenant admin", () => {
    it("approves a claim in manual review, and the change is audited", async () => {
      const claim = await claimAt("MANUAL_REVIEW");
      const updated = await changeClaimStatus(tenantId, claim.id, "APPROVED", manager());
      expect(updated.status).toBe("APPROVED");
      const audit = await prisma.auditLog.findFirst({ where: { targetId: claim.id, action: "CLAIM_STATUS_CHANGED" } });
      expect(audit?.actorUserId).toBe(users.manager);
    });

    it("rejects with a justification, as a tenant admin", async () => {
      const claim = await claimAt("MANUAL_REVIEW");
      const updated = await changeClaimStatus(tenantId, claim.id, "REJECTED", actor("admin", "TENANT_ADMIN"), "Keine Deckung.");
      expect(updated.status).toBe("REJECTED");
    });

    it("is refused a rejection without a justification", async () => {
      const claim = await claimAt("MANUAL_REVIEW");
      await expect(changeClaimStatus(tenantId, claim.id, "REJECTED", manager())).rejects.toThrow(
        ClaimTransitionReasonRequiredError,
      );
      await expectUntouched(claim.id, "MANUAL_REVIEW");
    });

    it("is refused a transition the state machine does not have", async () => {
      const claim = await claimAt("NEEDS_INFORMATION");
      await expect(changeClaimStatus(tenantId, claim.id, "APPROVED", manager())).rejects.toThrow(
        InvalidClaimTransitionError,
      );
      await expectUntouched(claim.id, "NEEDS_INFORMATION");
    });

    it("cannot reach PAID through a plain status change, which would skip the approved-amount check", async () => {
      const claim = await claimAt("SETTLEMENT");
      await expect(changeClaimStatus(tenantId, claim.id, "PAID", manager())).rejects.toThrow(
        ClaimTransitionRequiresActionError,
      );
      await expectUntouched(claim.id, "SETTLEMENT");
    });

    it("cannot reopen through a plain status change, which would skip the reopen audit entry", async () => {
      const claim = await claimAt("CLOSED");
      await expect(changeClaimStatus(tenantId, claim.id, "MANUAL_REVIEW", manager(), "Neues Gutachten.")).rejects.toThrow(
        ClaimTransitionRequiresActionError,
      );
      await expectUntouched(claim.id, "CLOSED");
    });
  });

  describe("tenant isolation", () => {
    it("refuses a manager of another tenant and leaves the claim unchanged", async () => {
      const claim = await claimAt("MANUAL_REVIEW");
      await expect(
        changeClaimStatus(otherTenantId, claim.id, "APPROVED", actor("foreignManager", "MANAGER")),
      ).rejects.toThrow(ForbiddenError);
      await expectUntouched(claim.id, "MANUAL_REVIEW");
    });
  });

  describe("the low-level transition", () => {
    it("re-checks the role against the status it reads inside the transaction", async () => {
      // As if the claim had been closed between the route's check and the
      // write: the agent's hand-off to MANUAL_REVIEW would now be a reopen.
      const claim = await claimAt("CLOSED");
      await expect(
        transitionClaimStatus(tenantId, claim.id, "MANUAL_REVIEW", {
          reason: "Wiederaufnahme",
          actorUserId: users.agent,
          actorRole: "CLAIMS_AGENT",
        }),
      ).rejects.toThrow(ClaimTransitionForbiddenError);
      await expectUntouched(claim.id, "CLOSED");
    });

    it("never lets an automated caller decide a claim — the AI analysis job included", async () => {
      for (const [from, to] of [
        ["MANUAL_REVIEW", "APPROVED"],
        ["MANUAL_REVIEW", "REJECTED"],
        ["SETTLEMENT", "PAID"],
        ["APPROVED", "CLOSED"],
      ] as const) {
        const claim = await claimAt(from);
        await expect(
          transitionClaimStatus(tenantId, claim.id, to, { reason: "automatisch", actorUserId: null }),
        ).rejects.toThrow(ClaimTransitionForbiddenError);
        await expectUntouched(claim.id, from);
      }
    });

    it("still lets the AI analysis job move a claim through handling", async () => {
      const claim = await claimAt("PROCESSING");
      const updated = await transitionClaimStatus(tenantId, claim.id, "AI_REVIEW", { reason: null, actorUserId: null });
      expect(updated.status).toBe("AI_REVIEW");
    });
  });
});
