import { config } from "@/lib/config";
import { logger } from "@/lib/logger";
import type { PromptDocument } from "@/ai/analysis/prompts";
import type { ClaimAnalysis } from "@/ai/analysis/schema";

/**
 * Prepares a claim's documents for the model, within fixed budgets:
 *
 * - text: AI_MAX_INPUT_CHARS per document, AI_MAX_TOTAL_INPUT_CHARS for all
 *   together; anything cut is marked `truncated` and shown to the reviewer.
 * - images: JPEG and PNG photos are sent as they are, downscaled to at most
 *   MAX_EDGE pixels when large; a PDF with (almost) no text layer — a scan —
 *   has its first AI_PDF_RENDER_PAGES pages rendered to PNG. At most
 *   AI_MAX_IMAGES images per analysis, in document order.
 * - HEIC/HEIF photos cannot be read by the supported models; they are
 *   listed as skipped with a reason, which becomes a "please resend as JPEG
 *   or PDF" item for the reviewer.
 *
 * Images are only prepared for a provider that reads them.
 */

const SCANNED_PDF_TEXT_CHARS = 200;
const MAX_EDGE = 2000;
/** Below this size a JPEG/PNG is sent untouched. */
const PASS_THROUGH_BYTES = 1_500_000;

export interface SourceDocument {
  id: string;
  originalFilename: string;
  mimeType: string;
  extractedText: string | null;
  qrBillPayload?: string | null;
}

export interface PreparedDocuments {
  documents: PromptDocument[];
  skipped: ClaimAnalysis["skippedDocuments"];
}

type Image = PromptDocument["images"][number];

/** pdf-parse appends "-- 1 of 3 --" page markers; they carry nothing. */
export function cleanExtractedText(text: string): string {
  return text.replace(/^-- \d+ of \d+ --$/gm, "").replace(/\n{3,}/g, "\n\n").trim();
}

async function downscale(buffer: Buffer): Promise<Image | null> {
  const { loadImage, createCanvas } = await import("@napi-rs/canvas");
  const img = await loadImage(buffer);
  const scale = Math.min(1, MAX_EDGE / Math.max(img.width, img.height));
  const canvas = createCanvas(Math.max(1, Math.round(img.width * scale)), Math.max(1, Math.round(img.height * scale)));
  canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
  const jpeg = await canvas.encode("jpeg", 85);
  return { mimeType: "image/jpeg", base64: Buffer.from(jpeg).toString("base64"), page: null };
}

export async function photoToImage(buffer: Buffer, mimeType: "image/jpeg" | "image/png"): Promise<Image | null> {
  if (buffer.length <= PASS_THROUGH_BYTES) return { mimeType, base64: buffer.toString("base64"), page: null };
  return downscale(buffer);
}

export async function renderPdfPages(buffer: Buffer, maxPages: number): Promise<Image[]> {
  if (maxPages <= 0) return [];
  const { PDFParse } = await import("pdf-parse");
  const parser = new PDFParse({ data: new Uint8Array(buffer) });
  try {
    const shots = await parser.getScreenshot({ scale: 1.5, imageBuffer: true, imageDataUrl: false, first: maxPages });
    return shots.pages
      .filter((p) => p.data && p.data.length)
      .map((p) => ({ mimeType: "image/png" as const, base64: Buffer.from(p.data).toString("base64"), page: p.pageNumber }));
  } finally {
    await parser.destroy();
  }
}

export async function prepareDocuments(
  docs: SourceDocument[],
  opts: { acceptsImages: boolean; load: (documentId: string) => Promise<Buffer> },
): Promise<PreparedDocuments> {
  const documents: PromptDocument[] = [];
  const skipped: PreparedDocuments["skipped"] = [];
  let textBudget = config.AI_MAX_TOTAL_INPUT_CHARS;
  let imageBudget = opts.acceptsImages ? config.AI_MAX_IMAGES : 0;

  for (const d of docs) {
    const isImage = d.mimeType.startsWith("image/");
    // For photos the stored "text" is at most a placeholder from the extract job.
    const full = isImage ? "" : cleanExtractedText(d.extractedText ?? "");
    const allowed = Math.min(full.length, config.AI_MAX_INPUT_CHARS, textBudget);
    const text = full.slice(0, allowed);
    textBudget -= text.length;
    let truncated = text.length < full.length;
    const images: Image[] = [];

    if (opts.acceptsImages) {
      try {
        if (d.mimeType === "image/heic" || d.mimeType === "image/heif") {
          skipped.push({
            documentId: d.id,
            filename: d.originalFilename,
            reason: "HEIC/HEIF-Fotos kann das KI-Modell nicht lesen. Bitte als JPEG, PNG oder PDF nachreichen lassen oder selbst sichten.",
          });
          continue;
        }
        if ((d.mimeType === "image/jpeg" || d.mimeType === "image/png") && imageBudget > 0) {
          const img = await photoToImage(await opts.load(d.id), d.mimeType);
          if (img) images.push(img);
        } else if (d.mimeType === "application/pdf" && full.length < SCANNED_PDF_TEXT_CHARS && imageBudget > 0) {
          images.push(...(await renderPdfPages(await opts.load(d.id), Math.min(config.AI_PDF_RENDER_PAGES, imageBudget))));
        }
      } catch (err) {
        logger.warn("ai.input.image_failed", { documentId: d.id, mimeType: d.mimeType, error: err instanceof Error ? err.name : "unknown" });
        if (isImage) {
          skipped.push({ documentId: d.id, filename: d.originalFilename, reason: "Das Bild konnte nicht verarbeitet werden." });
          continue;
        }
      }
      imageBudget -= images.length;
      if (isImage && images.length === 0) truncated = true; // over the image budget
    }

    documents.push({ documentId: d.id, filename: d.originalFilename, mimeType: d.mimeType, text, images, truncated, qrBillPayload: d.qrBillPayload ?? null });
  }
  return { documents, skipped };
}
