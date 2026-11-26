import crypto from "node:crypto";
import { prisma } from "@/lib/prisma";
import { getStorageProvider } from "@/storage";
import { validateUploadedFile, MAX_DOCUMENTS_PER_CLAIM } from "@/security/file-validation";
import { isBlockedExtension } from "@/security/malware-scan";
import { recordAuditLog } from "@/services/audit-service";
import { scheduleDocumentScan } from "@/services/claim-service";
import { ForbiddenError } from "@/server/tenant-context";

export class DocumentUploadError extends Error {
  constructor(message: string) {
    super(message);
  }
}

export interface UploadDocumentResult {
  documentId: string;
}

/**
 * Handles one uploaded file for a claim (spec §9, §90, §136). Storage keys
 * are always a fresh UUID — never the original filename — and the file
 * stays non-downloadable (scanStatus=UPLOADED) until the async malware
 * scan clears it (spec §158).
 */
export async function uploadClaimDocument(params: {
  tenantId: string;
  claimId: string;
  file: Buffer;
  originalFilename: string;
  uploadedById?: string | null;
}): Promise<UploadDocumentResult> {
  const claim = await prisma.claim.findFirst({ where: { id: params.claimId, tenantId: params.tenantId, deletedAt: null } });
  if (!claim) throw new ForbiddenError("Claim not found in this tenant.");

  const existingCount = await prisma.document.count({ where: { claimId: claim.id, deletedAt: null } });
  if (existingCount >= MAX_DOCUMENTS_PER_CLAIM) {
    throw new DocumentUploadError(`Maximal ${MAX_DOCUMENTS_PER_CLAIM} Dokumente pro Fall.`);
  }

  if (isBlockedExtension(params.originalFilename)) {
    throw new DocumentUploadError("Dieser Dateityp ist nicht erlaubt.");
  }

  const validation = await validateUploadedFile(params.file, params.originalFilename);
  if (!validation.valid) {
    throw new DocumentUploadError(validation.reason ?? "Datei ungültig.");
  }

  const storageKey = `claims/${params.tenantId}/${claim.id}/${crypto.randomUUID()}`;
  await getStorageProvider().putObject({
    key: storageKey,
    body: params.file,
    contentType: validation.detectedMimeType!,
  });

  const document = await prisma.document.create({
    data: {
      tenantId: params.tenantId,
      claimId: claim.id,
      storageKey,
      originalFilename: params.originalFilename,
      sanitizedFilename: validation.sanitizedFilename,
      mimeType: validation.detectedMimeType!,
      size: params.file.length,
      checksumSha256: validation.checksumSha256,
      uploadedById: params.uploadedById ?? undefined,
    },
  });

  await recordAuditLog({
    tenantId: params.tenantId,
    actorUserId: params.uploadedById,
    action: "DOCUMENT_UPLOADED",
    targetType: "Document",
    targetId: document.id,
    metadata: { claimId: claim.id, mimeType: document.mimeType, size: document.size },
  });

  await scheduleDocumentScan(params.tenantId, document.id);

  return { documentId: document.id };
}

/**
 * `claimId` is required, not optional: the caller addresses a document
 * through a claim (/claims/:id/documents/:documentId), and matching only on
 * the tenant would let any document be fetched through any claim of that
 * tenant. Enforced here rather than in the route so no future route can
 * forget it.
 */
export async function getDownloadableDocument(
  tenantId: string,
  claimId: string,
  documentId: string,
  actorUserId?: string | null,
  /** Whether this access is a browser preview (decided from the stored type, for the audit entry). */
  opts: { preview?: (mimeType: string) => boolean } = {},
) {
  const document = await prisma.document.findFirst({ where: { id: documentId, tenantId, claimId, deletedAt: null } });
  if (!document) throw new ForbiddenError("Document not found for this claim.");
  if (document.scanStatus !== "CLEAN") {
    throw new ForbiddenError("This document is not yet available for download.");
  }

  await recordAuditLog({
    tenantId,
    actorUserId,
    action: "DOCUMENT_DOWNLOADED",
    targetType: "Document",
    targetId: document.id,
    metadata: { claimId: document.claimId, ...(opts.preview?.(document.mimeType) ? { preview: true } : {}) },
  });

  return document;
}

/** Same claim-scoping requirement as `getDownloadableDocument`. */
export async function deleteDocument(tenantId: string, claimId: string, documentId: string, actorUserId: string) {
  const document = await prisma.document.findFirst({ where: { id: documentId, tenantId, claimId, deletedAt: null } });
  if (!document) throw new ForbiddenError("Document not found for this claim.");

  await prisma.document.update({ where: { id: document.id }, data: { deletedAt: new Date() } });
  await recordAuditLog({
    tenantId,
    actorUserId,
    action: "DOCUMENT_DELETED",
    targetType: "Document",
    targetId: document.id,
    metadata: { claimId: document.claimId },
  });
}
