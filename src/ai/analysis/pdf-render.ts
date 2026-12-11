/**
 * Renders PDF pages to PNG at a fixed width, never at a factor of the page
 * size: a PDF may declare a page of 5 x 5 metres, and rendering that at 1.5x
 * would need gigabytes of memory and take the worker down for every tenant.
 * A tiny probe render first reads each page's proportions; pages more than
 * three times as long as wide (or wide as long) are not documents to read
 * and are skipped, which also bounds the height.
 */

export const MAX_PAGE_ASPECT = 3;

export interface RenderedPage {
  page: number;
  png: Buffer;
  width: number;
  height: number;
}

export async function renderPdfPagesBounded(buffer: Buffer, opts: { width: number; maxPages: number }): Promise<RenderedPage[]> {
  if (opts.maxPages <= 0) return [];
  const { PDFParse } = await import("pdf-parse");
  const parser = new PDFParse({ data: new Uint8Array(buffer) });
  try {
    const probe = await parser.getScreenshot({ desiredWidth: 16, first: opts.maxPages, imageBuffer: false, imageDataUrl: false });
    const pages = probe.pages
      .filter((p) => p.width > 0 && p.height > 0 && p.height / p.width <= MAX_PAGE_ASPECT && p.width / p.height <= MAX_PAGE_ASPECT)
      .map((p) => p.pageNumber);
    if (!pages.length) return [];
    const shots = await parser.getScreenshot({ desiredWidth: opts.width, partial: pages, imageBuffer: true, imageDataUrl: false });
    return shots.pages
      .filter((p) => p.data && p.data.length)
      .map((p) => ({ page: p.pageNumber, png: Buffer.from(p.data), width: p.width, height: p.height }));
  } finally {
    await parser.destroy();
  }
}
