import { prisma } from "@/lib/prisma";
import { logger } from "@/lib/logger";
import { getStorageProvider } from "@/storage";
import { extractText } from "@/ai/ocr";
import type { DocumentExtractJob } from "@/jobs/queue";
import { maybeTriggerClaimAnalysis } from "@/services/claim-service";
import { readSwissQrBills } from "@/ai/analysis/qr-reader";

const EXTRACTION_VERSION = "extract-v1";

export async function handleDocumentExtract(data: DocumentExtractJob): Promise<void> {
  const document = await prisma.document.findFirst({
    where: { id: data.documentId, tenantId: data.tenantId, deletedAt: null, scanStatus: "CLEAN" },
  });
  if (!document) return;

  await prisma.document.update({ where: { id: document.id }, data: { processingStatus: "PROCESSING" } });

  try {
    const buffer = await getStorageProvider().getObject(document.storageKey);
    const { text, provider } = await extractText(buffer, document.mimeType);
    // The Swiss QR Code is read locally, without AI; a failure never fails the extraction.
    const qrBills = await readSwissQrBills(buffer, document.mimeType).catch((err) => {
      logger.warn("document.qr_read_failed", { documentId: document.id, error: err instanceof Error ? err.name : "unknown" });
      return [];
    });

    await prisma.document.update({
      where: { id: document.id },
      data: {
        extractedText: text,
        qrBillPayload: qrBills[0]?.payload ?? null,
        ocrProvider: provider,
        extractionVersion: EXTRACTION_VERSION,
        processingStatus: "COMPLETED",
      },
    });
    await maybeTriggerClaimAnalysis(document.tenantId, document.claimId).catch(() => undefined);
  } catch (err) {
    logger.error("document.extract failed", { documentId: document.id, error: String(err) });
    await prisma.document.update({ where: { id: document.id }, data: { processingStatus: "FAILED" } });
    await maybeTriggerClaimAnalysis(document.tenantId, document.claimId).catch(() => undefined);
  }
}
