import jsQR from "jsqr";
import { renderPdfPagesBounded } from "@/ai/analysis/pdf-render";

/**
 * Reads the Swiss QR Code (payment part of a QR-bill) from an uploaded PDF
 * or photo, without AI. PDF pages are rendered locally at a fixed width; photos are decoded at
 * their original resolution, because the copy downscaled for the AI loses
 * small codes. A second pass at a higher resolution catches small or blurred
 * codes. Only Swiss QR payloads (starting with "SPC") are returned; any other
 * QR code on the document is ignored.
 *
 * The result goes to the invoice audit, which compares it with what the
 * invoice prints (amount, account, invoice number, UID, date, VAT) — the
 * data the bank would actually pay from.
 */

export interface DecodedQrBill {
  payload: string;
  /** PDF page (1-based), or null for a photo. */
  page: number | null;
}

/** A Swiss QR payload is at most 997 characters; anything longer is not one. */
const MAX_PAYLOAD = 1000;
/** Photos larger than this are scaled down first, to bound memory and time. */
const MAX_PHOTO_EDGE = 4000;
/** Page widths for PDFs: an A4 page at about 2x, then 3x for small codes — fixed widths, whatever size the PDF declares. */
const PDF_WIDTHS = [1200, 1800];

type Canvas = import("@napi-rs/canvas").Canvas;

function decodeCanvas(canvas: Canvas): string | null {
  const ctx = canvas.getContext("2d");
  const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const result = jsQR(new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength), width, height, { inversionAttempts: "dontInvert" });
  const text = result?.data?.replace(/\r\n?/g, "\n") ?? null;
  return text && text.startsWith("SPC\n") && text.length <= MAX_PAYLOAD ? text : null;
}

async function canvasOf(buffer: Buffer, scale = 1): Promise<Canvas> {
  const { loadImage, createCanvas } = await import("@napi-rs/canvas");
  const img = await loadImage(buffer);
  const fit = Math.min(scale, MAX_PHOTO_EDGE / Math.max(img.width, img.height));
  const canvas = createCanvas(Math.max(1, Math.round(img.width * fit)), Math.max(1, Math.round(img.height * fit)));
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff"; // transparent PNGs: decode against white, not black
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas;
}


export async function readSwissQrBills(buffer: Buffer, mimeType: string, opts: { maxPages?: number } = {}): Promise<DecodedQrBill[]> {
  const found = new Map<string, DecodedQrBill>();
  if (mimeType === "application/pdf") {
    for (const width of PDF_WIDTHS) {
      for (const { page, png } of await renderPdfPagesBounded(buffer, { width, maxPages: opts.maxPages ?? 3 })) {
        const payload = decodeCanvas(await canvasOf(png));
        if (payload && !found.has(payload)) found.set(payload, { payload, page });
      }
      if (found.size) break;
    }
  } else if (mimeType === "image/jpeg" || mimeType === "image/png") {
    for (const scale of [1, 2]) {
      const payload = decodeCanvas(await canvasOf(buffer, scale));
      if (payload) {
        found.set(payload, { payload, page: null });
        break;
      }
    }
  }
  return [...found.values()];
}
