import { describe, it, expect, beforeAll, afterAll } from "vitest";
import crypto from "node:crypto";
import { prisma } from "@/lib/prisma";
import { getStorageProvider } from "@/storage";
import { handleExportGenerate } from "@/jobs/handlers/export-generate";
import { closeAllQueues } from "@/jobs/queue";

/**
 * A policyholder's privacy export contains their own data in this tenant, in
 * the same allow-listed form as the portal: no internal claim fields, no
 * deleted documents, no extracted text or storage keys, no staff names, and
 * nothing another tenant holds. Synthetic records only.
 */
describe("Privacy export (integration)", () => {
  const suffix = crypto.randomUUID().slice(0, 8);
  let tenantA: string, tenantB: string, portalUser: string, staff: string, claimId: string;
  const keys: string[] = [];

  async function exportFor(tenantId: string) {
    const request = await prisma.privacyRequest.create({ data: { tenantId, requestedById: portalUser, type: "EXPORT" } });
    await handleExportGenerate({ privacyRequestId: request.id, tenantId });
    const exp = await prisma.dataExport.findUniqueOrThrow({ where: { privacyRequestId: request.id } });
    keys.push(exp.storageKey!);
    return (await getStorageProvider().getObject(exp.storageKey!)).toString("utf-8");
  }

  beforeAll(async () => {
    tenantA = (await prisma.tenant.create({ data: { name: `Export A ${suffix}`, slug: `exp-a-${suffix}` } })).id;
    tenantB = (await prisma.tenant.create({ data: { name: `Export B ${suffix}`, slug: `exp-b-${suffix}` } })).id;
    portalUser = (await prisma.user.create({ data: { email: `exp-portal-${suffix}@example.invalid`, passwordHash: "unused" } })).id;
    staff = (await prisma.user.create({ data: { email: `exp-staff-${suffix}@example.invalid`, passwordHash: "unused", firstName: "Sina", lastName: "Sachbearbeiterin" } })).id;
    await prisma.membership.create({ data: { userId: portalUser, tenantId: tenantA, role: "CUSTOMER", status: "ACTIVE" } });
    await prisma.membership.create({ data: { userId: portalUser, tenantId: tenantB, role: "CUSTOMER", status: "ACTIVE" } });
    // The person's record is held by tenant B; tenant A has none.
    const customer = await prisma.customer.create({ data: { tenantId: tenantB, userId: portalUser, firstName: "Petra", lastName: "Portal", email: `exp-portal-${suffix}@example.invalid` } });
    const claim = await prisma.claim.create({
      data: {
        tenantId: tenantB,
        customerId: customer.id,
        claimNumber: `EXP-${suffix}`,
        claimType: "Hausrat",
        incidentDate: new Date("2026-03-01"),
        description: "Synthetischer Fall für den Export.",
        status: "MANUAL_REVIEW",
        priority: "HIGH",
        reserveAmountCents: 777_000,
        approvedAmountCents: 123_400,
        assignedUserId: staff,
      },
    });
    claimId = claim.id;
    await prisma.document.create({
      data: { tenantId: tenantB, claimId, storageKey: `claims/${tenantB}/${claimId}/geloescht`, originalFilename: "fremd.pdf", sanitizedFilename: "fremd.pdf", mimeType: "application/pdf", size: 1, checksumSha256: crypto.randomUUID(), scanStatus: "CLEAN", extractedText: "Arztbericht einer anderen Person", deletedAt: new Date() },
    });
    await prisma.document.create({
      data: { tenantId: tenantB, claimId, storageKey: `claims/${tenantB}/${claimId}/rechnung`, originalFilename: "rechnung.pdf", sanitizedFilename: "rechnung.pdf", mimeType: "application/pdf", size: 1, checksumSha256: crypto.randomUUID(), scanStatus: "CLEAN", extractedText: "INTERNER-TEXTAUSZUG" },
    });
    await prisma.message.create({ data: { tenantId: tenantB, claimId, authorType: "AGENT", authorUserId: staff, visibility: "CUSTOMER", body: "Wir prüfen Ihre Meldung." } });
    await prisma.message.create({ data: { tenantId: tenantB, claimId, authorType: "AGENT", authorUserId: staff, visibility: "INTERNAL", body: "Interne Notiz zur Reserve" } });
  });

  afterAll(async () => {
    for (const key of keys) await getStorageProvider().deleteObject(key).catch(() => undefined);
    await prisma.privacyRequest.deleteMany({ where: { tenantId: { in: [tenantA, tenantB] } } });
    await prisma.message.deleteMany({ where: { tenantId: tenantB } });
    await prisma.document.deleteMany({ where: { tenantId: tenantB } });
    await prisma.claim.deleteMany({ where: { tenantId: tenantB } });
    await prisma.customer.deleteMany({ where: { tenantId: tenantB } });
    await prisma.auditLog.deleteMany({ where: { tenantId: { in: [tenantA, tenantB] } } });
    await prisma.membership.deleteMany({ where: { userId: { in: [portalUser, staff] } } });
    await prisma.user.deleteMany({ where: { id: { in: [portalUser, staff] } } });
    await prisma.tenant.deleteMany({ where: { id: { in: [tenantA, tenantB] } } });
    await closeAllQueues();
    await prisma.$disconnect();
  });

  it("contains the person's claim in the allow-listed portal form only", async () => {
    const text = await exportFor(tenantB);
    const data = JSON.parse(text);
    expect(data.claims).toHaveLength(1);
    expect(data.claims[0]).toMatchObject({ id: claimId, claimNumber: `EXP-${suffix}`, approvedAmountCents: null });
    expect(data.claims[0].documents.map((d: { sanitizedFilename: string }) => d.sanitizedFilename)).toEqual(["rechnung.pdf"]);
    expect(data.claims[0].messages.map((m: { body: string }) => m.body)).toEqual(["Wir prüfen Ihre Meldung."]);
    for (const hidden of ["reserveAmountCents", "777000", "priority", "assignedUserId", staff, "Sachbearbeiterin", "extractedText", "INTERNER-TEXTAUSZUG", "Arztbericht", "storageKey", "Interne Notiz", "idempotencyKey"]) {
      expect(text, hidden).not.toContain(hidden);
    }
  });

  it("includes a claim deleted but still in its grace period, marked as deleted", async () => {
    await prisma.claim.update({ where: { id: claimId }, data: { deletedAt: new Date() } });
    try {
      const data = JSON.parse(await exportFor(tenantB));
      expect(data.claims).toHaveLength(1);
      expect(data.claims[0]).toMatchObject({ id: claimId, deleted: true });
    } finally {
      await prisma.claim.update({ where: { id: claimId }, data: { deletedAt: null } });
    }
  });

  it("contains nothing another tenant holds about the person", async () => {
    const data = JSON.parse(await exportFor(tenantA));
    expect(data.customerProfile).toBeNull();
    expect(data.claims).toEqual([]);
    expect(data.memberships.map((m: { tenantId: string }) => m.tenantId)).toEqual([tenantA]);
  });
});
