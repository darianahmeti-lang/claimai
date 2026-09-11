import { describe, it, expect, beforeAll, afterAll } from "vitest";
import crypto from "node:crypto";
import { prisma } from "@/lib/prisma";
import { createClaim, transitionClaimStatus, reopenClaim } from "@/services/claim-service";
import { listAuditLogs } from "@/services/audit-service";
import { listNotifications } from "@/services/notification-service";
import { ForbiddenError } from "@/server/tenant-context";
import { ClaimTransitionReasonRequiredError, InvalidClaimTransitionError } from "@/domain/claim-workflow";
import { closeAllQueues } from "@/jobs/queue";

/**
 * Controlled reopening of a settled claim (new evidence, a complaint, a
 * recovery action). Against a real database because the parts that matter
 * here — clearing closedAt, the history entry, the audit action and the
 * notification — only exist once the write actually happened.
 */
describe("Claim reopening (integration)", () => {
  const suffix = crypto.randomUUID().slice(0, 8);
  let tenantId: string;
  let managerId: string;
  let agentId: string;

  async function closedClaim() {
    const { claim } = await createClaim(
      tenantId,
      {
        firstName: "Wieder",
        lastName: "Eroeffnung",
        email: `reopen-${crypto.randomUUID()}@example.invalid`,
        claimType: "Fahrzeug",
        incidentDate: new Date().toISOString(),
        description: "Ein abgeschlossener Fall, der wieder geöffnet werden soll.",
      },
      { source: "API" },
    );
    for (const step of ["PROCESSING", "MANUAL_REVIEW", "APPROVED", "CLOSED"] as const) {
      await transitionClaimStatus(tenantId, claim.id, step, { reason: null, actorUserId: managerId });
    }
    return prisma.claim.findUniqueOrThrow({ where: { id: claim.id } });
  }

  beforeAll(async () => {
    const tenant = await prisma.tenant.create({ data: { name: `Reopen ${suffix}`, slug: `reopen-${suffix}` } });
    tenantId = tenant.id;

    const manager = await prisma.user.create({
      data: { email: `mgr-${suffix}@example.invalid`, passwordHash: "unused", emailVerifiedAt: new Date() },
    });
    managerId = manager.id;
    await prisma.membership.create({ data: { userId: manager.id, tenantId, role: "MANAGER", status: "ACTIVE" } });

    const agent = await prisma.user.create({
      data: { email: `agt-${suffix}@example.invalid`, passwordHash: "unused", emailVerifiedAt: new Date() },
    });
    agentId = agent.id;
    await prisma.membership.create({ data: { userId: agent.id, tenantId, role: "CLAIMS_AGENT", status: "ACTIVE" } });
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

  it("puts the claim back into manual review and clears closedAt", async () => {
    const claim = await closedClaim();
    expect(claim.status).toBe("CLOSED");
    expect(claim.closedAt).not.toBeNull();

    const reopened = await reopenClaim(tenantId, claim.id, { userId: managerId, role: "MANAGER" }, "Neues Gutachten eingegangen.");

    expect(reopened.status).toBe("MANUAL_REVIEW");
    // A reopened claim that kept closedAt would still be counted as settled
    // by the processing-time KPI and by any closed-claims report.
    expect(reopened.closedAt).toBeNull();
  });

  it("records the reopen on the claim's history with its justification", async () => {
    const claim = await closedClaim();
    await reopenClaim(tenantId, claim.id, { userId: managerId, role: "MANAGER" }, "Beschwerde des Versicherungsnehmers.");

    const latest = await prisma.claimStatusHistory.findFirstOrThrow({
      where: { claimId: claim.id },
      orderBy: { createdAt: "desc" },
    });
    expect(latest.fromStatus).toBe("CLOSED");
    expect(latest.toStatus).toBe("MANUAL_REVIEW");
    expect(latest.reason).toBe("Beschwerde des Versicherungsnehmers.");
    expect(latest.changedById).toBe(managerId);
  });

  it("writes a dedicated audit action an auditor can search for", async () => {
    const claim = await closedClaim();
    await reopenClaim(tenantId, claim.id, { userId: managerId, role: "MANAGER" }, "Regressforderung geprüft.");

    const trail = await listAuditLogs({ tenantId, claimId: claim.id, pageSize: 100 });
    const reopened = trail.items.filter((e) => e.action === "CLAIM_REOPENED");
    expect(reopened).toHaveLength(1);
    expect(reopened[0].actorUserId).toBe(managerId);
  });

  it("notifies the claims team", async () => {
    const claim = await closedClaim();
    const before = (await listNotifications(tenantId, agentId)).length;

    await reopenClaim(tenantId, claim.id, { userId: managerId, role: "MANAGER" }, "Neue Belege nachgereicht.");

    const after = await listNotifications(tenantId, agentId);
    expect(after.length).toBeGreaterThan(before);
    expect(after.some((n) => n.type === "CLAIM_REOPENED" && n.claimId === claim.id)).toBe(true);
  });

  it("refuses a claims agent — reopening is a management decision", async () => {
    const claim = await closedClaim();
    await expect(
      reopenClaim(tenantId, claim.id, { userId: agentId, role: "CLAIMS_AGENT" }, "Möchte den Fall nochmal ansehen."),
    ).rejects.toThrow(ForbiddenError);

    const untouched = await prisma.claim.findUniqueOrThrow({ where: { id: claim.id } });
    expect(untouched.status).toBe("CLOSED");
    expect(untouched.closedAt).not.toBeNull();
  });

  it("refuses a reopen without a justification", async () => {
    const claim = await closedClaim();
    await expect(reopenClaim(tenantId, claim.id, { userId: managerId, role: "MANAGER" }, "   ")).rejects.toThrow(
      ClaimTransitionReasonRequiredError,
    );
  });

  it("refuses to reopen a claim that is not closed", async () => {
    const { claim } = await createClaim(
      tenantId,
      {
        firstName: "Offen",
        lastName: "Fall",
        email: `open-${crypto.randomUUID()}@example.invalid`,
        claimType: "Hausrat",
        incidentDate: new Date().toISOString(),
        description: "Ein noch laufender Fall kann nicht wiedereröffnet werden.",
      },
      { source: "API" },
    );
    await expect(
      reopenClaim(tenantId, claim.id, { userId: managerId, role: "MANAGER" }, "Versuch."),
    ).rejects.toThrow(InvalidClaimTransitionError);
  });

  it("refuses to reopen a claim of another tenant", async () => {
    const claim = await closedClaim();
    const other = await prisma.tenant.create({ data: { name: `Other ${suffix}`, slug: `other-reopen-${suffix}` } });
    try {
      await expect(
        reopenClaim(other.id, claim.id, { userId: managerId, role: "TENANT_ADMIN" }, "Fremdzugriff."),
      ).rejects.toThrow(ForbiddenError);
      const untouched = await prisma.claim.findUniqueOrThrow({ where: { id: claim.id } });
      expect(untouched.status).toBe("CLOSED");
    } finally {
      await prisma.tenant.deleteMany({ where: { id: other.id } });
    }
  });

  it("can be closed again after reopening, and closedAt is set afresh", async () => {
    const claim = await closedClaim();
    const firstClosedAt = claim.closedAt!;
    await reopenClaim(tenantId, claim.id, { userId: managerId, role: "MANAGER" }, "Nochmal prüfen.");

    await transitionClaimStatus(tenantId, claim.id, "APPROVED", { reason: null, actorUserId: managerId });
    const closedAgain = await transitionClaimStatus(tenantId, claim.id, "CLOSED", { reason: null, actorUserId: managerId });

    expect(closedAgain.status).toBe("CLOSED");
    expect(closedAgain.closedAt).not.toBeNull();
    expect(closedAgain.closedAt!.getTime()).toBeGreaterThanOrEqual(firstClosedAt.getTime());
  });
});
