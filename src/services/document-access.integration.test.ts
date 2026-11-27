import { describe, it, expect, beforeAll, afterAll } from "vitest";
import crypto from "node:crypto";
import { prisma } from "@/lib/prisma";
import { getDownloadableDocument } from "@/services/document-service";
import { ForbiddenError } from "@/server/tenant-context";

/**
 * A document can be opened only after the malware scan released it, only
 * through its own claim and tenant, and not once deleted. Synthetic records.
 */
describe("Document access (integration)", () => {
  const suffix = crypto.randomUUID().slice(0, 8);
  let tenantId: string, claimId: string, otherClaimId: string;

  async function doc(scanStatus: "UPLOADED" | "SCANNING" | "CLEAN" | "INFECTED" | "REJECTED", deletedAt: Date | null = null) {
    return (
      await prisma.document.create({
        data: {
          tenantId,
          claimId,
          storageKey: `claims/${tenantId}/${claimId}/${crypto.randomUUID()}`,
          originalFilename: `${scanStatus}.pdf`,
          sanitizedFilename: `${scanStatus}.pdf`,
          mimeType: "application/pdf",
          size: 10,
          checksumSha256: crypto.randomUUID(),
          scanStatus,
          deletedAt,
        },
      })
    ).id;
  }

  beforeAll(async () => {
    tenantId = (await prisma.tenant.create({ data: { name: `Doc ${suffix}`, slug: `doc-${suffix}` } })).id;
    const customer = await prisma.customer.create({ data: { tenantId, firstName: "Doku", lastName: "Ment", email: `doc-${suffix}@example.invalid` } });
    const base = { tenantId, customerId: customer.id, claimType: "Hausrat", incidentDate: new Date("2026-02-01"), description: "Synthetisch." };
    claimId = (await prisma.claim.create({ data: { ...base, claimNumber: `DOC-${suffix}-1` } })).id;
    otherClaimId = (await prisma.claim.create({ data: { ...base, claimNumber: `DOC-${suffix}-2` } })).id;
  });

  afterAll(async () => {
    await prisma.auditLog.deleteMany({ where: { tenantId } });
    await prisma.document.deleteMany({ where: { tenantId } });
    await prisma.claim.deleteMany({ where: { tenantId } });
    await prisma.customer.deleteMany({ where: { tenantId } });
    await prisma.tenant.delete({ where: { id: tenantId } });
    await prisma.$disconnect();
  });

  it("opens a released document and audits the access", async () => {
    const id = await doc("CLEAN");
    expect((await getDownloadableDocument(tenantId, claimId, id, null)).id).toBe(id);
    expect(await prisma.auditLog.count({ where: { tenantId, action: "DOCUMENT_DOWNLOADED", targetId: id } })).toBe(1);
  });

  it.each(["UPLOADED", "SCANNING", "INFECTED", "REJECTED"] as const)("refuses a document in scan state %s", async (state) => {
    const id = await doc(state);
    await expect(getDownloadableDocument(tenantId, claimId, id, null)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("refuses a deleted document and one addressed through another claim", async () => {
    await expect(getDownloadableDocument(tenantId, claimId, await doc("CLEAN", new Date()), null)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(getDownloadableDocument(tenantId, otherClaimId, await doc("CLEAN"), null)).rejects.toBeInstanceOf(ForbiddenError);
  });
});
