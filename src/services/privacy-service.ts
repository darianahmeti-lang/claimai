import { prisma } from "@/lib/prisma";
import { recordAuditLog } from "@/services/audit-service";
import { exportGenerateQueue } from "@/jobs/queue";

/**
 * Privacy Center backend (spec §28-33, §172): DSG/GDPR-oriented export,
 * deletion and rectification request workflow. This implements the
 * technical mechanics only — it does not itself constitute legal
 * compliance (see docs/privacy/*.md).
 */
export async function createExportRequest(tenantId: string, requestedById: string) {
  const request = await prisma.privacyRequest.create({
    data: { tenantId, requestedById, type: "EXPORT", status: "PENDING" },
  });
  await exportGenerateQueue.add("generate", { privacyRequestId: request.id, tenantId });
  await recordAuditLog({ tenantId, actorUserId: requestedById, action: "PRIVACY_REQUEST_CREATED", targetType: "PrivacyRequest", targetId: request.id, metadata: { type: "EXPORT" } });
  return request;
}

export async function createDeletionRequest(tenantId: string, requestedById: string, targetType: "ACCOUNT" | "CUSTOMER" | "CLAIM" | "DOCUMENT", targetId: string) {
  // Claims tied to an active, unresolved insurance case cannot be deleted
  // outright (legal/contractual retention, spec §31) — they are marked
  // blocked with a reason rather than silently ignored.
  if (targetType === "CLAIM") {
    const claim = await prisma.claim.findFirst({ where: { id: targetId, tenantId } });
    if (claim && !["CLOSED", "ARCHIVED", "REJECTED"].includes(claim.status)) {
      const blocked = await prisma.dataDeletionRequest.create({
        data: { tenantId, targetType, targetId, status: "BLOCKED", blockedReason: "Fall ist noch nicht abgeschlossen." },
      });
      return blocked;
    }
  }

  const request = await prisma.dataDeletionRequest.create({ data: { tenantId, targetType, targetId, status: "PENDING" } });

  await prisma.$transaction(async (tx) => {
    if (targetType === "CLAIM") {
      await tx.claim.update({ where: { id: targetId }, data: { deletedAt: new Date() } });
    } else if (targetType === "CUSTOMER") {
      await tx.customer.update({ where: { id: targetId }, data: { deletedAt: new Date() } });
    } else if (targetType === "ACCOUNT") {
      await tx.user.update({ where: { id: targetId }, data: { deletedAt: new Date() } });
    } else if (targetType === "DOCUMENT") {
      await tx.document.update({ where: { id: targetId }, data: { deletedAt: new Date() } });
    }
  });

  await prisma.dataDeletionRequest.update({ where: { id: request.id }, data: { status: "COMPLETED", completedAt: new Date() } });
  await recordAuditLog({ tenantId, actorUserId: requestedById, action: "DATA_DELETED", targetType, targetId });
  return request;
}

export async function getPrivacyRequestStatus(tenantId: string, requestId: string) {
  return prisma.privacyRequest.findFirst({ where: { id: requestId, tenantId }, include: { export: true } });
}
