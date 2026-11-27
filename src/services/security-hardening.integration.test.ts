import { describe, it, expect, beforeAll, afterAll } from "vitest";
import crypto from "node:crypto";
import * as OTPAuth from "otpauth";
import { prisma } from "@/lib/prisma";
import { createClaim, getClaimForTenant, customerClaimView, customerClaimListItem, assignClaim } from "@/services/claim-service";
import { createDeletionRequest, PrivacyTargetNotFoundError } from "@/services/privacy-service";
import { changeUserRole, RoleChangeRefusedError } from "@/services/tenant-service";
import { encryptMfaSecret, verifyMfaCode, completePasswordReset } from "@/services/auth-service";
import { hashToken } from "@/security/password";
import { ForbiddenError } from "@/server/tenant-context";
import { closeAllQueues } from "@/jobs/queue";

/**
 * Regression tests for the Phase 2 security audit (docs/ASSESSMENT.md,
 * findings S1, S2, S8, S9, S11, S12). Synthetic records only.
 */
describe("Security hardening (integration)", () => {
  const suffix = crypto.randomUUID().slice(0, 8);
  const tenants: string[] = [];
  const users: string[] = [];

  async function tenantWithClaim(label: string) {
    const tenant = await prisma.tenant.create({ data: { name: `Hardening ${label} ${suffix}`, slug: `hardening-${label}-${suffix}` } });
    tenants.push(tenant.id);
    const admin = await prisma.user.create({
      data: { email: `hard-${label}-admin-${suffix}@example.invalid`, passwordHash: "unused", emailVerifiedAt: new Date() },
    });
    users.push(admin.id);
    await prisma.membership.create({ data: { userId: admin.id, tenantId: tenant.id, role: "TENANT_ADMIN", status: "ACTIVE" } });
    const { claim } = await createClaim(
      tenant.id,
      {
        firstName: "Test",
        lastName: label,
        email: `hard-${label}-${suffix}@example.invalid`,
        claimType: "Haushalt",
        incidentDate: "2026-03-01T00:00:00.000Z",
        description: "Synthetischer Testfall für die Sicherheitsprüfung.",
      },
      { source: "API" },
    );
    const doc = await prisma.document.create({
      data: {
        tenantId: tenant.id,
        claimId: claim.id,
        storageKey: `test/${crypto.randomUUID()}`,
        originalFilename: "beleg.pdf",
        sanitizedFilename: "beleg.pdf",
        mimeType: "application/pdf",
        size: 10,
        checksumSha256: crypto.randomUUID(),
        scanStatus: "CLEAN",
        processingStatus: "COMPLETED",
      },
    });
    return { tenantId: tenant.id, adminId: admin.id, claim, doc };
  }

  let a: Awaited<ReturnType<typeof tenantWithClaim>>;
  let b: Awaited<ReturnType<typeof tenantWithClaim>>;

  beforeAll(async () => {
    a = await tenantWithClaim("a");
    b = await tenantWithClaim("b");
  });

  afterAll(async () => {
    for (const id of tenants) {
      await prisma.dataDeletionRequest.deleteMany({ where: { tenantId: id } });
      await prisma.auditLog.deleteMany({ where: { tenantId: id } });
      await prisma.aIRun.deleteMany({ where: { tenantId: id } });
      await prisma.message.deleteMany({ where: { tenantId: id } });
      await prisma.document.deleteMany({ where: { tenantId: id } });
      await prisma.claim.deleteMany({ where: { tenantId: id } });
      await prisma.customer.deleteMany({ where: { tenantId: id } });
      await prisma.membership.deleteMany({ where: { tenantId: id } });
      await prisma.tenant.deleteMany({ where: { id } });
    }
    await prisma.passwordResetToken.deleteMany({ where: { userId: { in: users } } });
    await prisma.session.deleteMany({ where: { userId: { in: users } } });
    await prisma.user.deleteMany({ where: { id: { in: users } } });
    await closeAllQueues();
    await prisma.$disconnect();
  });

  describe("S1: privacy deletion stays inside the tenant", () => {
    it.each(["CLAIM", "CUSTOMER", "DOCUMENT"] as const)("refuses to delete another tenant's %s", async (targetType) => {
      const targetId = targetType === "CLAIM" ? b.claim.id : targetType === "CUSTOMER" ? b.claim.customerId : b.doc.id;
      await expect(createDeletionRequest(a.tenantId, a.adminId, targetType, targetId)).rejects.toBeInstanceOf(PrivacyTargetNotFoundError);
    });

    it("leaves the other tenant's records untouched", async () => {
      expect((await prisma.claim.findUniqueOrThrow({ where: { id: b.claim.id } })).deletedAt).toBeNull();
      expect((await prisma.customer.findUniqueOrThrow({ where: { id: b.claim.customerId } })).deletedAt).toBeNull();
      expect((await prisma.document.findUniqueOrThrow({ where: { id: b.doc.id } })).deletedAt).toBeNull();
    });

    it("still deletes a document of the caller's own tenant", async () => {
      await createDeletionRequest(a.tenantId, a.adminId, "DOCUMENT", a.doc.id);
      expect((await prisma.document.findUniqueOrThrow({ where: { id: a.doc.id } })).deletedAt).not.toBeNull();
    });
  });

  describe("S2: the policyholder view is an allow-list", () => {
    it("contains no internal notes, AI runs, rule results, reserve, status reasons or staff", async () => {
      await prisma.message.createMany({
        data: [
          { tenantId: b.tenantId, claimId: b.claim.id, authorType: "AGENT", visibility: "INTERNAL", body: "Interner Verdacht" },
          { tenantId: b.tenantId, claimId: b.claim.id, authorType: "AGENT", visibility: "CUSTOMER", body: "Bitte Rechnung senden" },
        ],
      });
      await prisma.aIRun.create({
        data: { tenantId: b.tenantId, claimId: b.claim.id, provider: "mock", model: "m", promptVersion: "v", status: "COMPLETED", output: { secret: true } },
      });
      await prisma.claim.update({ where: { id: b.claim.id }, data: { reserveAmountCents: 500000, assignedUserId: b.adminId } });

      const view = customerClaimView(await getClaimForTenant(b.tenantId, b.claim.id));
      const json = JSON.stringify(view);
      expect(json).not.toContain("Interner Verdacht");
      expect(json).toContain("Bitte Rechnung senden");
      expect(view.aiRuns).toEqual([]);
      expect(view.ruleResults).toEqual([]);
      expect(view.assignedAgent).toBeNull();
      expect(json).not.toContain("reserveAmountCents");
      expect(json).not.toContain(`hard-b-admin-${suffix}`);
      expect(view.documents.every((d) => typeof d.sanitizedFilename === "string")).toBe(true);
      expect(view.statusHistory.every((h) => !("reason" in h) && !("changedBy" in h))).toBe(true);
    });

    it("gives a policyholder's claim list only allow-listed fields", async () => {
      await prisma.claim.update({ where: { id: b.claim.id }, data: { priority: "URGENT", aiStatus: "COMPLETED" } });
      const item = customerClaimListItem(await prisma.claim.findUniqueOrThrow({ where: { id: b.claim.id } }));
      expect(Object.keys(item).sort()).toEqual(
        ["amountCents", "approvedAmountCents", "claimNumber", "claimType", "createdAt", "currency", "id", "incidentDate", "status"].sort(),
      );
      // The approved amount only once decided.
      await prisma.claim.update({ where: { id: b.claim.id }, data: { approvedAmountCents: 1_000_00 } });
      expect(customerClaimListItem(await prisma.claim.findUniqueOrThrow({ where: { id: b.claim.id } })).approvedAmountCents).toBeNull();
    });
  });

  describe("S8: role changes", () => {
    it("refuses to demote the last active admin, including oneself", async () => {
      await expect(changeUserRole(a.tenantId, a.adminId, a.adminId, "MANAGER")).rejects.toBeInstanceOf(RoleChangeRefusedError);
    });

    it("still lets an invited admin be changed while one admin is active", async () => {
      const invited = await prisma.user.create({ data: { email: `hard-invited-${suffix}@example.invalid`, passwordHash: "unused" } });
      users.push(invited.id);
      await prisma.membership.create({ data: { userId: invited.id, tenantId: a.tenantId, role: "TENANT_ADMIN", status: "INVITED" } });
      await expect(changeUserRole(a.tenantId, a.adminId, invited.id, "MANAGER")).resolves.toMatchObject({ role: "MANAGER" });
    });

    it("refuses to turn a policyholder login into a staff account", async () => {
      const portal = await prisma.user.create({ data: { email: `hard-portal-${suffix}@example.invalid`, passwordHash: "unused" } });
      users.push(portal.id);
      await prisma.membership.create({ data: { userId: portal.id, tenantId: a.tenantId, role: "CUSTOMER", status: "ACTIVE" } });
      await expect(changeUserRole(a.tenantId, a.adminId, portal.id, "TENANT_ADMIN")).rejects.toBeInstanceOf(RoleChangeRefusedError);
    });
  });

  describe("S12: assignment", () => {
    it("assigns claims only to staff", async () => {
      const viewer = await prisma.user.create({ data: { email: `hard-viewer-${suffix}@example.invalid`, passwordHash: "unused" } });
      users.push(viewer.id);
      await prisma.membership.create({ data: { userId: viewer.id, tenantId: a.tenantId, role: "VIEWER", status: "ACTIVE" } });
      await expect(assignClaim(a.tenantId, a.claim.id, viewer.id, a.adminId)).rejects.toBeInstanceOf(ForbiddenError);
      await expect(assignClaim(a.tenantId, a.claim.id, a.adminId, a.adminId)).resolves.toBeTruthy();
    });
  });

  describe("S9: one-time codes are single use", () => {
    it("accepts a TOTP code once", async () => {
      const secret = new OTPAuth.Secret({ size: 20 });
      const user = await prisma.user.create({
        data: {
          email: `hard-mfa-${suffix}@example.invalid`,
          passwordHash: "unused",
          mfaEnabled: true,
          mfaSecretEncrypted: encryptMfaSecret(secret.base32),
        },
      });
      users.push(user.id);
      const code = new OTPAuth.TOTP({ secret }).generate();
      expect(await verifyMfaCode(user.id, code)).toBe(true);
      expect(await verifyMfaCode(user.id, code)).toBe(false);
    });
  });

  describe("S11: password reset", () => {
    it("invalidates every other open reset link once one is used", async () => {
      const user = await prisma.user.create({ data: { email: `hard-reset-${suffix}@example.invalid`, passwordHash: "unused" } });
      users.push(user.id);
      const expiresAt = new Date(Date.now() + 3600_000);
      await prisma.passwordResetToken.createMany({
        data: [
          { userId: user.id, tokenHash: hashToken(`first-${suffix}-token`), expiresAt },
          { userId: user.id, tokenHash: hashToken(`second-${suffix}-token`), expiresAt },
        ],
      });
      await completePasswordReset(`first-${suffix}-token`, "Ein-sehr-sicheres-Passwort-2026!");
      await expect(completePasswordReset(`second-${suffix}-token`, "Noch-ein-sicheres-Passwort-2026!")).rejects.toThrow();
    });
  });
});
