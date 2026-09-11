import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { prisma } from "@/lib/prisma";
import { recordAuditLog, listAuditLogs } from "@/services/audit-service";
import crypto from "node:crypto";

/**
 * Regression test for a real bug found during manual runtime verification:
 * a claim's audit trail (the "Audit-Log" tab) only ever matched entries
 * with a direct `targetType: "Claim"`, silently excluding everything
 * logged against the claim's documents or AI runs (uploads, malware
 * rejections, downloads, deletions, AI decisions) even though those
 * events always carry the owning claim's id in `metadata.claimId`.
 */
describe("audit-service (integration): listAuditLogs for a claim", () => {
  let tenantId: string;
  let claimId: string;

  beforeAll(async () => {
    const tenant = await prisma.tenant.create({ data: { name: "Audit Log Test Tenant", slug: `audit-${crypto.randomUUID()}` } });
    tenantId = tenant.id;
    claimId = crypto.randomUUID();
  });

  afterAll(async () => {
    await prisma.auditLog.deleteMany({ where: { tenantId } });
    await prisma.tenant.deleteMany({ where: { id: tenantId } });
    await prisma.$disconnect();
  });

  it("includes Document- and AIRun-targeted events that only reference the claim via metadata.claimId", async () => {
    const documentId = crypto.randomUUID();
    const aiRunId = crypto.randomUUID();

    await recordAuditLog({ tenantId, action: "CLAIM_CREATED", targetType: "Claim", targetId: claimId, metadata: { claimNumber: "CL-TEST" } });
    await recordAuditLog({ tenantId, action: "DOCUMENT_UPLOADED", targetType: "Document", targetId: documentId, metadata: { claimId } });
    await recordAuditLog({ tenantId, action: "DOCUMENT_REJECTED", targetType: "Document", targetId: documentId, metadata: { claimId, result: "INFECTED" } });
    await recordAuditLog({ tenantId, action: "AI_DECISION_OVERRIDDEN", targetType: "AIRun", targetId: aiRunId, metadata: { claimId } });

    // A different claim's events must never leak in.
    const otherClaimId = crypto.randomUUID();
    await recordAuditLog({ tenantId, action: "DOCUMENT_UPLOADED", targetType: "Document", targetId: crypto.randomUUID(), metadata: { claimId: otherClaimId } });

    const result = await listAuditLogs({ tenantId, claimId });

    expect(result.total).toBe(4);
    const actions = result.items.map((i) => i.action).sort();
    expect(actions).toEqual(["AI_DECISION_OVERRIDDEN", "CLAIM_CREATED", "DOCUMENT_REJECTED", "DOCUMENT_UPLOADED"].sort());
    expect(result.items.every((i) => i.action !== "DOCUMENT_UPLOADED" || i.targetId !== otherClaimId)).toBe(true);
  });
});
