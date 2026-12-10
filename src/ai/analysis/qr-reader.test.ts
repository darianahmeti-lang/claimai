import { describe, it, expect } from "vitest";
import QRCode from "qrcode";
import { readSwissQrBills } from "@/ai/analysis/qr-reader";
import { makeImagePdf, makeTextPdf, renderTextImage } from "@/ai/benchmark/pdf";
import { generateInvoiceCases } from "@/ai/benchmark/invoice-cases";
import { parseQrBill } from "@/domain/invoice/qr-bill";

const invoice = generateInvoiceCases(36).find((c) => c.invoice.qrPayload)!.invoice;
// The reader normalises line breaks (the standard allows CR+LF or LF).
const payload = invoice.qrPayload!.replace(/\r\n?/g, "\n");

describe("Swiss QR Code reader", () => {
  it("reads the QR code of a generated invoice PDF exactly, and it parses as a QR-bill", async () => {
    const found = await readSwissQrBills(makeTextPdf(invoice.text, { qrPayload: invoice.qrPayload! }), "application/pdf");
    expect(found).toEqual([{ payload, page: 1 }]);
    expect(parseQrBill(found[0].payload).ok).toBe(true);
  }, 30_000);

  it("reads it from a scanned PDF without text layer and from photos (JPEG tilted, PNG)", async () => {
    const scan = await renderTextImage(invoice.text, { qrPayload: invoice.qrPayload!, rotate: 1.5 });
    expect((await readSwissQrBills(makeImagePdf(scan.data, scan.width, scan.height), "application/pdf")).map((f) => f.payload)).toEqual([payload]);
    const photo = await renderTextImage(invoice.text, { qrPayload: invoice.qrPayload!, rotate: 4, width: 2000, height: 2800 });
    expect(await readSwissQrBills(photo.data, "image/jpeg")).toEqual([{ payload, page: null }]);
    const png = await renderTextImage(invoice.text, { qrPayload: invoice.qrPayload!, format: "png" });
    expect((await readSwissQrBills(png.data, "image/png")).map((f) => f.payload)).toEqual([payload]);
  }, 60_000);

  it("returns nothing for a document without QR code, a non-Swiss QR code or an unsupported type", async () => {
    expect(await readSwissQrBills(makeTextPdf(invoice.text), "application/pdf")).toEqual([]);
    const { createCanvas, loadImage } = await import("@napi-rs/canvas");
    const other = await loadImage(await QRCode.toBuffer("https://example.invalid/pay?x=1", { width: 400 }));
    const canvas = createCanvas(800, 800);
    canvas.getContext("2d").fillStyle = "#fff";
    canvas.getContext("2d").fillRect(0, 0, 800, 800);
    canvas.getContext("2d").drawImage(other, 200, 200);
    expect(await readSwissQrBills(Buffer.from(await canvas.encode("png")), "image/png")).toEqual([]);
    expect(await readSwissQrBills(Buffer.from("not an image"), "text/plain")).toEqual([]);
  }, 30_000);
});
