import { prisma } from "@/lib/prisma";
import { logger } from "@/lib/logger";
import { getStorageProvider } from "@/storage";
import { scanBuffer } from "@/security/malware-scan";
import { recordAuditLog } from "@/services/audit-service";
import { documentExtractQueue, type DocumentScanJob } from "@/jobs/queue";
import { maybeTriggerClaimAnalysis } from "@/services/claim-service";

/**
 * Upload -> Quarantine -> Malware Scan -> only CLEAN continues (spec §10,
 * §158, §188). The document stays UPLOADED/SCANNING (i.e. not downloadable)
 * until this completes; infected/failed files never reach AI processing.
 */
export async function handleDocumentScan(data: DocumentScanJob): Promise<void> {
  // Re-verify tenant scoping inside the worker — never trust the job payload
  // alone (spec §137).
  const document = await prisma.document.findFirst({
    where: { id: data.documentId, tenantId: data.tenantId, deletedAt: null },
  });
  if (!document) {
    logger.warn("document.scan: document not found or not in tenant", { documentId: data.documentId });
    return;
  }

  await prisma.document.update({ where: { id: document.id }, data: { scanStatus: "SCANNING" } });

  try {
    const buffer = await getStorageProvider().getObject(document.storageKey);
    const result = await scanBuffer(buffer);

    await prisma.document.update({ where: { id: document.id }, data: { scanStatus: result } });

    if (result === "CLEAN") {
      await documentExtractQueue.add("extract", { documentId: document.id, tenantId: document.tenantId });
    } else {
      await prisma.document.update({
        where: { id: document.id },
        data: { rejectionReason: result === "INFECTED" ? "Malware erkannt." : "Scan fehlgeschlagen." },
      });
      await recordAuditLog({
        tenantId: document.tenantId,
        action: "DOCUMENT_REJECTED",
        targetType: "Document",
        targetId: document.id,
        metadata: { claimId: document.claimId, result },
      });
      // Rejected/infected is a terminal state too — it must not leave the
      // claim stuck waiting forever for a document that will never extract.
      await maybeTriggerClaimAnalysis(document.tenantId, document.claimId).catch(() => undefined);
    }
  } catch (err) {
    logger.error("document.scan failed", { documentId: document.id, error: String(err) });
    await prisma.document.update({ where: { id: document.id }, data: { scanStatus: "REJECTED", rejectionReason: "Scan-Fehler." } });
    await maybeTriggerClaimAnalysis(document.tenantId, document.claimId).catch(() => undefined);
  }
}
