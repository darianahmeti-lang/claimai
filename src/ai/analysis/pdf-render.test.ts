import { describe, it, expect } from "vitest";
import { renderPdfPagesBounded } from "@/ai/analysis/pdf-render";
import { makeTextPdf } from "@/ai/benchmark/pdf";

/** A one-page PDF with the given page size in points and a little text. */
function pdfWithPage(width: number, height: number): Buffer {
  const content = `BT /F1 24 Tf 40 ${height - 60} Td (Rechnung Nr. 1) Tj ET`;
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

describe("bounded PDF rendering", () => {
  it("renders an A4 page at the requested width", async () => {
    const [page] = await renderPdfPagesBounded(makeTextPdf(["Rechnung Nr. 1"]), { width: 900, maxPages: 3 });
    expect(page.width).toBe(900);
    expect(page.height).toBeGreaterThan(1200);
    expect(page.height).toBeLessThan(1300);
  });

  it("renders a page declared as 5 x 5 metres at the same small width instead of gigabytes", async () => {
    const started = Date.now();
    const [page] = await renderPdfPagesBounded(pdfWithPage(14400, 14400), { width: 900, maxPages: 1 });
    expect(page.width).toBe(900);
    expect(page.height).toBe(900);
    expect(Date.now() - started).toBeLessThan(10_000);
  });

  it("skips pages far longer than wide, and renders nothing for zero pages", async () => {
    expect(await renderPdfPagesBounded(pdfWithPage(200, 14400), { width: 900, maxPages: 1 })).toEqual([]);
    expect(await renderPdfPagesBounded(makeTextPdf(["x"]), { width: 900, maxPages: 0 })).toEqual([]);
  });
});
