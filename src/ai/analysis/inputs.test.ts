import { describe, it, expect } from "vitest";
import { prepareDocuments, cleanExtractedText } from "@/ai/analysis/inputs";
import { makeImagePdf, makeTextPdf, renderTextImage } from "@/ai/benchmark/pdf";
import { extractText } from "@/ai/ocr";

describe("prepareDocuments", () => {
  it("renders the pages of a scanned PDF (no text layer) for a vision model", async () => {
    const scan = await renderTextImage(["Rechnung Nr. 77", "Total CHF 980.00"], { width: 620, height: 877 });
    const pdf = makeImagePdf(scan.data, scan.width, scan.height);
    const extracted = await extractText(pdf, "application/pdf");
    expect(cleanExtractedText(extracted.text)).toBe("");

    const { documents, skipped } = await prepareDocuments(
      [{ id: "d1", originalFilename: "scan.pdf", mimeType: "application/pdf", extractedText: extracted.text }],
      { acceptsImages: true, load: async () => pdf },
    );
    expect(skipped).toEqual([]);
    expect(documents[0].images).toHaveLength(1);
    expect(documents[0].images[0]).toMatchObject({ mimeType: "image/png", page: 1 });
  });

  it("sends a PDF with a text layer as text only", async () => {
    const pdf = makeTextPdf([
      "Garage Muster AG, Industriestrasse 4, 8600 Dübendorf",
      "Offerte Nr. 2026-311 vom 05.02.2026",
      "Fahrzeug: VW Golf, Kontrollschild ZH 482113",
      "Stossstange hinten ersetzen CHF 1’850.00",
      "Lackierung und Kleinmaterial CHF 600.00",
      "Total CHF 2’450.00",
    ]);
    const extracted = await extractText(pdf, "application/pdf");
    expect(extracted.text).toContain("Total CHF 2’450.00");
    const { documents } = await prepareDocuments(
      [{ id: "d1", originalFilename: "offerte.pdf", mimeType: "application/pdf", extractedText: extracted.text }],
      { acceptsImages: true, load: async () => pdf },
    );
    expect(documents[0].images).toEqual([]);
    expect(documents[0].text).not.toContain("-- 1 of 1 --");
  });

  it("re-encodes a large photo as a downscaled JPEG", async () => {
    const big = await renderTextImage(["Foto"], { width: 3000, height: 4000, format: "png" });
    // Padding past the pass-through size; decoders ignore bytes after the image end.
    const padded = Buffer.concat([big.data, Buffer.alloc(Math.max(0, 1_600_000 - big.data.length))]);
    const { documents } = await prepareDocuments([{ id: "p", originalFilename: "foto.png", mimeType: "image/png", extractedText: null }], {
      acceptsImages: true,
      load: async () => padded,
    });
    expect(documents[0].images).toHaveLength(1);
    expect(documents[0].images[0].mimeType).toBe("image/jpeg");
    expect(Buffer.from(documents[0].images[0].base64, "base64").length).toBeLessThan(padded.length);
  });

  it("lists HEIC photos as skipped with a reason, for a vision model", async () => {
    const { documents, skipped } = await prepareDocuments(
      [{ id: "h", originalFilename: "IMG_0001.heic", mimeType: "image/heic", extractedText: null }],
      { acceptsImages: true, load: async () => Buffer.alloc(10) },
    );
    expect(documents).toEqual([]);
    expect(skipped[0]).toMatchObject({ documentId: "h", filename: "IMG_0001.heic" });
  });

  it("loads nothing for a provider that does not read images", async () => {
    let loads = 0;
    const { documents } = await prepareDocuments([{ id: "p", originalFilename: "foto.jpg", mimeType: "image/jpeg", extractedText: "[placeholder]" }], {
      acceptsImages: false,
      load: async () => {
        loads++;
        return Buffer.alloc(0);
      },
    });
    expect(loads).toBe(0);
    expect(documents[0]).toMatchObject({ text: "", images: [] });
  });

  it("keeps to the total text budget and marks what was cut", async () => {
    const long = "x".repeat(50_000);
    const { documents } = await prepareDocuments(
      [1, 2, 3].map((i) => ({ id: `d${i}`, originalFilename: `${i}.pdf`, mimeType: "application/pdf", extractedText: long })),
      { acceptsImages: false, load: async () => Buffer.alloc(0) },
    );
    const total = documents.reduce((n, d) => n + d.text.length, 0);
    expect(total).toBeLessThanOrEqual(60_000);
    expect(documents.every((d) => d.truncated)).toBe(true);
  });
});
