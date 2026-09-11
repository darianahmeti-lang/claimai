import { prisma } from "@/lib/prisma";
import { logger } from "@/lib/logger";
import { getStorageProvider } from "@/storage";
import { extractText } from "@/ai/ocr";
import type { DocumentExtractJob } from "@/jobs/queue";
import { maybeTriggerClaimAnalysis } from "@/services/claim-service";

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

    await prisma.document.update({
      where: { id: document.id },
      data: {
        extractedText: text,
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
