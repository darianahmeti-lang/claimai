import crypto from "node:crypto";
import path from "node:path";
import { fileTypeFromBuffer } from "file-type";

/**
 * Upload validation (spec §9, §136): never trusts the browser-supplied
 * filename, extension or MIME type — the actual file bytes are sniffed.
 * Archives, executables, HTML/SVG/JS are always rejected: claim evidence is
 * limited to PDFs and photos, which removes an entire class of upload abuse
 * (zip bombs, HTML/SVG script injection, executables) by design rather than
 * by trying to detect abuse inside a permitted format.
 */
export const ALLOWED_MIME_TYPES = new Set([
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/heic",
  "image/heif",
]);

export const MAX_FILE_SIZE_BYTES = 25 * 1024 * 1024; // 25 MB
export const MAX_DOCUMENTS_PER_CLAIM = 20;
/** Upper bound for one multipart upload request, checked before the body is read. */
export const MAX_UPLOAD_REQUEST_BYTES = 100 * 1024 * 1024;

export interface FileValidationResult {
  valid: boolean;
  reason?: string;
  detectedMimeType?: string;
  sanitizedFilename: string;
  checksumSha256: string;
}

export function sanitizeFilename(original: string): string {
  const base = path.basename(original).normalize("NFKD");
  const cleaned = base.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-150);
  return cleaned || "document";
}

export async function validateUploadedFile(buffer: Buffer, originalFilename: string): Promise<FileValidationResult> {
  const sanitizedFilename = sanitizeFilename(originalFilename);
  const checksumSha256 = crypto.createHash("sha256").update(buffer).digest("hex");

  if (buffer.length === 0) {
    return { valid: false, reason: "Die Datei ist leer.", sanitizedFilename, checksumSha256 };
  }
  if (buffer.length > MAX_FILE_SIZE_BYTES) {
    return { valid: false, reason: "Die Datei ist grösser als 25 MB.", sanitizedFilename, checksumSha256 };
  }

  const detected = await fileTypeFromBuffer(buffer);
  const detectedMimeType = detected?.mime;

  // HEIC/HEIF detection in `file-type` can be inconsistent across encoders;
  // fall back to checking the ISO-BMFF 'ftyp' box brand explicitly.
  const looksLikeHeic =
    buffer.length > 12 &&
    buffer.toString("ascii", 4, 8) === "ftyp" &&
    ["heic", "heix", "hevc", "heif", "mif1"].includes(buffer.toString("ascii", 8, 12).trim());

  const finalMime = detectedMimeType ?? (looksLikeHeic ? "image/heic" : undefined);

  if (!finalMime || !ALLOWED_MIME_TYPES.has(finalMime)) {
    return {
      valid: false,
      reason: "Dateityp nicht unterstützt. Erlaubt sind PDF, JPG, PNG und HEIC.",
      detectedMimeType: finalMime,
      sanitizedFilename,
      checksumSha256,
    };
  }

  return { valid: true, detectedMimeType: finalMime, sanitizedFilename, checksumSha256 };
}
