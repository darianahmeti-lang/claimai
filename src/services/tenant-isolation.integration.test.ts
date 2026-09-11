import { describe, it, expect, beforeAll, afterAll } from "vitest";
import crypto from "node:crypto";
import { prisma } from "@/lib/prisma";
import { createClaim, getClaimForTenant, listClaims } from "@/services/claim-service";
import { uploadClaimDocument, getDownloadableDocument, deleteDocument } from "@/services/document-service";
import { listAuditLogs } from "@/services/audit-service";
import { listNotifications, markNotificationRead, notifyClaimStaff } from "@/services/notification-service";
import { ForbiddenError } from "@/server/tenant-context";
import { closeAllQueues } from "@/jobs/queue";

/**
 * The whole promise of the product to an insurer is that its book of claims
 * is invisible to every other insurer on the platform. This runs the same
 * four-way matrix over every tenant-owned entity a claims department
 * touches — claims, documents, audit logs, notifications and AI runs:
 *
 *   tenant A -> its own record   : allowed
 *   tenant A -> tenant B's record: denied
 *   tenant B -> its own record   : allowed
 *   tenant B -> tenant A's record: denied
 *
 * Against a real database, because a scoping mistake here is the one class
 * of bug that cannot be walked back once real claim data is on the system.
 */
describe("Tenant isolation matrix (integration)", () => {
  const suffix = crypto.randomUUID().slice(0, 8);

  let tenantA: string;
  let tenantB: string;
  let staffA: string;
  let staffB: string;
  let claimA: string;
  let claimB: string;
  let docA: string;
  let docB: string;
  let aiRunA: string;
  let aiRunB: string;

  // Smallest valid PNG, so the real upload path (magic-byte sniffing,
  // checksum, storage) runs rather than a stubbed shortcut.
  function pngBytes(): Buffer {
    return Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
      "base64",
    );
  }

  async function seedTenant(label: string) {
    const tenant = await prisma.tenant.create({
      data: { name: `Isolation ${label} ${suffix}`, slug: `isolation-${label}-${suffix}`.toLowerCase() },
    });
    const staff = await prisma.user.create({
      data: { email: `iso-${label}-${suffix}@example.invalid`.toLowerCase(), passwordHash: "unused", emailVerifiedAt: new Date() },
    });
    await prisma.membership.create({
      data: { userId: staff.id, tenantId: tenant.id, role: "CLAIMS_AGENT", status: "ACTIVE" },
    });

    const { claim } = await createClaim(
      tenant.id,
      {
        firstName: "Vers",
        lastName: label,
        email: `kunde-${label}-${suffix}@example.invalid`,
        claimType: "Fahrzeug",
        incidentDate: new Date().toISOString(),
        description: `Schadenfall für Mandant ${label} zur Isolationsprüfung.`,
      },
      { source: "API" },
    );

    const { documentId } = await uploadClaimDocument({
      tenantId: tenant.id,
      claimId: claim.id,
      file: pngBytes(),
      originalFilename: `beleg-${label}.png`,
      uploadedById: staff.id,
    });
    // Downloads are only served for documents that passed the scan; set the
    // end state the background worker would reach so the access rule itself
    // is what the test exercises.
    await prisma.document.update({ where: { id: documentId }, data: { scanStatus: "CLEAN" } });

    const aiRun = await prisma.aIRun.create({
      data: { tenantId: tenant.id, claimId: claim.id, provider: "mock", model: "mock", promptVersion: "v1", status: "COMPLETED" },
    });

    await notifyClaimStaff(tenant.id, claim.id, {
      type: "CLAIM_CREATED",
      title: `Neue Schadenmeldung ${claim.claimNumber}`,
      body: "Isolationsprüfung",
    });

    return { tenantId: tenant.id, staffId: staff.id, claimId: claim.id, documentId, aiRunId: aiRun.id };
  }

  beforeAll(async () => {
    const a = await seedTenant("a");
    const b = await seedTenant("b");
    tenantA = a.tenantId;
    staffA = a.staffId;
    claimA = a.claimId;
    docA = a.documentId;
    aiRunA = a.aiRunId;
    tenantB = b.tenantId;
    staffB = b.staffId;
    claimB = b.claimId;
    docB = b.documentId;
    aiRunB = b.aiRunId;
  });

  afterAll(async () => {
    const tenants = [tenantA, tenantB].filter(Boolean);
    const users = [staffA, staffB].filter(Boolean);
    await prisma.notification.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.auditLog.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.aIRun.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.document.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.claim.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.policy.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.customer.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.membership.deleteMany({ where: { userId: { in: users } } });
    await prisma.user.deleteMany({ where: { id: { in: users } } });
    await prisma.tenant.deleteMany({ where: { id: { in: tenants } } });
    await closeAllQueues();
    await prisma.$disconnect();
  });

  describe("claims", () => {
    it("serves each tenant its own claim", async () => {
      expect((await getClaimForTenant(tenantA, claimA)).id).toBe(claimA);
      expect((await getClaimForTenant(tenantB, claimB)).id).toBe(claimB);
    });

    it("denies each tenant the other's claim by direct id", async () => {
      await expect(getClaimForTenant(tenantA, claimB)).rejects.toThrow(ForbiddenError);
      await expect(getClaimForTenant(tenantB, claimA)).rejects.toThrow(ForbiddenError);
    });

    it("never leaks the other tenant's claim into a listing", async () => {
      const listA = await listClaims(tenantA, {});
      const listB = await listClaims(tenantB, {});
      expect(listA.items.map((c) => c.id)).toContain(claimA);
      expect(listA.items.map((c) => c.id)).not.toContain(claimB);
      expect(listB.items.map((c) => c.id)).toContain(claimB);
      expect(listB.items.map((c) => c.id)).not.toContain(claimA);
    });
  });

  describe("documents", () => {
    it("serves each tenant its own document", async () => {
      expect((await getDownloadableDocument(tenantA, claimA, docA)).id).toBe(docA);
      expect((await getDownloadableDocument(tenantB, claimB, docB)).id).toBe(docB);
    });

    it("denies each tenant the other's document", async () => {
      await expect(getDownloadableDocument(tenantA, claimA, docB)).rejects.toThrow(ForbiddenError);
      await expect(getDownloadableDocument(tenantB, claimB, docA)).rejects.toThrow(ForbiddenError);
      // Even when the foreign claim id is supplied alongside it.
      await expect(getDownloadableDocument(tenantA, claimB, docB)).rejects.toThrow(ForbiddenError);
      await expect(getDownloadableDocument(tenantB, claimA, docA)).rejects.toThrow(ForbiddenError);
    });

    it("refuses a document of a different claim inside the same tenant", async () => {
      // The sharper case: same insurer, two policyholders. Addressing one
      // claim's document through the other claim's URL must fail, otherwise
      // a portal login scoped to its own claim could still pull a stranger's
      // evidence. Tenant scoping alone does not catch this.
      const { claim: secondClaim } = await createClaim(
        tenantA,
        {
          firstName: "Zweiter",
          lastName: "Melder",
          email: `zweiter-${suffix}@example.invalid`,
          claimType: "Hausrat",
          incidentDate: new Date().toISOString(),
          description: "Ein zweiter Fall desselben Versicherers.",
        },
        { source: "API" },
      );

      await expect(getDownloadableDocument(tenantA, secondClaim.id, docA)).rejects.toThrow(ForbiddenError);
      await expect(deleteDocument(tenantA, secondClaim.id, docA, staffA)).rejects.toThrow(ForbiddenError);

      const untouched = await prisma.document.findUniqueOrThrow({ where: { id: docA } });
      expect(untouched.deletedAt).toBeNull();

      // The document is still reachable through its own claim.
      expect((await getDownloadableDocument(tenantA, claimA, docA)).id).toBe(docA);
    });

    it("refuses to delete a document belonging to another tenant", async () => {
      await expect(deleteDocument(tenantA, claimA, docB, staffA)).rejects.toThrow(ForbiddenError);
      await expect(deleteDocument(tenantB, claimB, docA, staffB)).rejects.toThrow(ForbiddenError);

      const stillThere = await prisma.document.findMany({
        where: { id: { in: [docA, docB] }, deletedAt: null },
        select: { id: true },
      });
      expect(stillThere).toHaveLength(2);
    });
  });

  describe("audit logs", () => {
    it("serves each tenant its own claim's trail and nothing of the other's", async () => {
      const forA = await listAuditLogs({ tenantId: tenantA, claimId: claimA });
      const forB = await listAuditLogs({ tenantId: tenantB, claimId: claimB });
      expect(forA.total).toBeGreaterThan(0);
      expect(forB.total).toBeGreaterThan(0);

      // Asking for the other tenant's claim must yield nothing, even though
      // the claim id is a valid one on the platform.
      expect((await listAuditLogs({ tenantId: tenantA, claimId: claimB })).total).toBe(0);
      expect((await listAuditLogs({ tenantId: tenantB, claimId: claimA })).total).toBe(0);
    });

    it("keeps tenant-wide audit listings separate", async () => {
      const forA = await listAuditLogs({ tenantId: tenantA, pageSize: 100 });
      const forB = await listAuditLogs({ tenantId: tenantB, pageSize: 100 });
      expect(forA.items.every((e) => e.tenantId === tenantA)).toBe(true);
      expect(forB.items.every((e) => e.tenantId === tenantB)).toBe(true);
    });
  });

  describe("notifications", () => {
    it("serves each tenant's staff only their own notifications", async () => {
      const forA = await listNotifications(tenantA, staffA);
      const forB = await listNotifications(tenantB, staffB);
      expect(forA.length).toBeGreaterThan(0);
      expect(forB.length).toBeGreaterThan(0);
      expect(forA.every((n) => n.tenantId === tenantA)).toBe(true);
      expect(forB.every((n) => n.tenantId === tenantB)).toBe(true);
    });

    it("returns nothing when reaching across the tenant boundary", async () => {
      expect(await listNotifications(tenantA, staffB)).toHaveLength(0);
      expect(await listNotifications(tenantB, staffA)).toHaveLength(0);
    });

    it("refuses to mark another tenant's notification as read", async () => {
      const [notificationB] = await listNotifications(tenantB, staffB);
      await markNotificationRead(tenantA, staffA, notificationB.id);
      const after = await prisma.notification.findUniqueOrThrow({ where: { id: notificationB.id } });
      expect(after.readAt).toBeNull();
    });
  });

  describe("AI runs", () => {
    it("serves each tenant its own run and denies the other's", async () => {
      expect(await prisma.aIRun.findFirst({ where: { id: aiRunA, tenantId: tenantA } })).not.toBeNull();
      expect(await prisma.aIRun.findFirst({ where: { id: aiRunB, tenantId: tenantB } })).not.toBeNull();
      expect(await prisma.aIRun.findFirst({ where: { id: aiRunB, tenantId: tenantA } })).toBeNull();
      expect(await prisma.aIRun.findFirst({ where: { id: aiRunA, tenantId: tenantB } })).toBeNull();
    });

    it("denies a run addressed through the other tenant's claim", async () => {
      // The shape the decision endpoint uses: run + claim + tenant together.
      expect(await prisma.aIRun.findFirst({ where: { id: aiRunA, claimId: claimB, tenantId: tenantB } })).toBeNull();
      expect(await prisma.aIRun.findFirst({ where: { id: aiRunB, claimId: claimA, tenantId: tenantA } })).toBeNull();
    });
  });

  describe("settlement figures and coverage", () => {
    it("keeps settlement amounts inside their own tenant", async () => {
      // Put a figure on tenant A's claim, then confirm tenant B's claim and
      // tenant B's dashboard are untouched by it.
      await prisma.claim.update({
        where: { id: claimA },
        data: { reserveAmountCents: 4_242_00, approvedAmountCents: 1_111_00, deductibleCents: 100_00 },
      });

      const foreign = await prisma.claim.findFirst({ where: { id: claimA, tenantId: tenantB } });
      expect(foreign).toBeNull();

      const ownB = await prisma.claim.findUniqueOrThrow({ where: { id: claimB } });
      expect(ownB.reserveAmountCents).toBeNull();
      expect(ownB.approvedAmountCents).toBeNull();
    });

    it("computes coverage from the claim's own tenant policy only", async () => {
      const forA = await getClaimForTenant(tenantA, claimA);
      const forB = await getClaimForTenant(tenantB, claimB);
      // Neither seeded claim carries a policy, so neither may assert cover.
      expect(forA.coverage.verdict).toBe("UNKNOWN");
      expect(forB.coverage.verdict).toBe("UNKNOWN");
      await expect(getClaimForTenant(tenantB, claimA)).rejects.toThrow(ForbiddenError);
    });
  });

  describe("claim idempotency", () => {
    it("does not let one tenant's idempotency key resolve to another tenant's claim", async () => {
      const sharedKey = crypto.randomUUID();
      const base = {
        firstName: "Makler",
        lastName: "Integration",
        email: `makler-${suffix}@example.invalid`,
        claimType: "Haftpflicht",
        incidentDate: new Date().toISOString(),
        description: "Derselbe Geschäftsvorfall, an zwei Versicherer gemeldet.",
        idempotencyKey: sharedKey,
      };

      const first = await createClaim(tenantA, base, { source: "API" });
      const second = await createClaim(tenantB, base, { source: "API" });

      // Tenant B must get its own new claim, not tenant A's.
      expect(second.isDuplicate).toBe(false);
      expect(second.claim.id).not.toBe(first.claim.id);
      expect(second.claim.tenantId).toBe(tenantB);

      // And a genuine retry within one tenant must still de-duplicate.
      const retry = await createClaim(tenantA, base, { source: "API" });
      expect(retry.isDuplicate).toBe(true);
      expect(retry.claim.id).toBe(first.claim.id);
    });
  });
});
