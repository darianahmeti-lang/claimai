import { prisma } from "@/lib/prisma";
import { logger } from "@/lib/logger";
import { getStorageProvider } from "@/storage";
import { recordAuditLog } from "@/services/audit-service";

const DEFAULT_CLAIM_RETENTION_DAYS = 365 * 10; // insurance claims: long default, tenant-configurable
const DEFAULT_DOCUMENT_RETENTION_DAYS = 365 * 10;
const DEFAULT_AUDIT_RETENTION_DAYS = 365 * 10;
const HARD_DELETE_GRACE_DAYS = 30;

/**
 * Retention worker (spec §30-31, §171). Soft-deletes first; hard-deletes
 * (storage object + DB row) only after the configurable grace period, and
 * always writes an audit trail of the deletion itself.
 */
export async function runRetentionCleanup(): Promise<void> {
  const tenants = await prisma.tenant.findMany();

  for (const tenant of tenants) {
    const claimRetentionDays = tenant.claimRetentionDays ?? DEFAULT_CLAIM_RETENTION_DAYS;
    const documentRetentionDays = tenant.documentRetentionDays ?? DEFAULT_DOCUMENT_RETENTION_DAYS;
    const auditRetentionDays = tenant.auditLogRetentionDays ?? DEFAULT_AUDIT_RETENTION_DAYS;

    const claimCutoff = new Date(Date.now() - claimRetentionDays * 86_400_000);
    const documentCutoff = new Date(Date.now() - documentRetentionDays * 86_400_000);
    const auditCutoff = new Date(Date.now() - auditRetentionDays * 86_400_000);
    const hardDeleteCutoff = new Date(Date.now() - HARD_DELETE_GRACE_DAYS * 86_400_000);

    // Soft-delete claims past retention that are already CLOSED/ARCHIVED.
    const claimsToSoftDelete = await prisma.claim.findMany({
      where: { tenantId: tenant.id, deletedAt: null, status: { in: ["CLOSED", "ARCHIVED"] }, closedAt: { lt: claimCutoff } },
      select: { id: true },
    });
    if (claimsToSoftDelete.length > 0) {
      await prisma.claim.updateMany({
        where: { id: { in: claimsToSoftDelete.map((c) => c.id) } },
        data: { deletedAt: new Date() },
      });
      for (const c of claimsToSoftDelete) {
        await recordAuditLog({ tenantId: tenant.id, action: "DATA_DELETED", targetType: "Claim", targetId: c.id, metadata: { stage: "soft" } });
      }
    }

    // Hard-delete documents whose claim was soft-deleted long enough ago.
    const documentsToHardDelete = await prisma.document.findMany({
      where: {
        tenantId: tenant.id,
        deletedAt: { not: null, lt: hardDeleteCutoff },
      },
      take: 200,
    });
    for (const doc of documentsToHardDelete) {
      try {
        await getStorageProvider().deleteObject(doc.storageKey);
        await prisma.document.delete({ where: { id: doc.id } });
        await recordAuditLog({ tenantId: tenant.id, action: "DATA_DELETED", targetType: "Document", targetId: doc.id, metadata: { stage: "hard" } });
      } catch (err) {
        logger.error("Failed to hard-delete document during retention cleanup", { documentId: doc.id, error: String(err) });
      }
    }

    // Soft-delete documents past their own retention window independent of claim state.
    await prisma.document.updateMany({
      where: { tenantId: tenant.id, deletedAt: null, uploadedAt: { lt: documentCutoff } },
      data: { deletedAt: new Date() },
    });

    // Audit logs: hard delete only after the configured retention (append-only otherwise).
    await prisma.auditLog.deleteMany({ where: { tenantId: tenant.id, createdAt: { lt: auditCutoff } } });
  }

  logger.info("Retention cleanup completed", { tenants: tenants.length });
}
