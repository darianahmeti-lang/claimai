import zlib from "node:zlib";
import QRCode from "qrcode";

/**
 * Minimal PDF writer for synthetic test documents: a text page (with a
 * real text layer, like a generated invoice) or a page that is just one
 * JPEG (like a scan, without text layer). Enough for tests and the
 * benchmark; not a general PDF library.
 */

const WIN_ANSI_EXTRA: Record<string, number> = { "€": 0x80, "’": 0x92, "‘": 0x91, "“": 0x93, "”": 0x94, "–": 0x96, "—": 0x97, "…": 0x85 };

function encodeWinAnsi(text: string): Buffer {
  const bytes: number[] = [];
  for (const ch of text) {
    const code = ch.codePointAt(0)!;
    if (WIN_ANSI_EXTRA[ch]) bytes.push(WIN_ANSI_EXTRA[ch]);
    else if (code < 256) bytes.push(code);
    else bytes.push(0x3f); // "?"
  }
  return Buffer.from(bytes);
}

function escapePdfString(buf: Buffer): Buffer {
  const out: number[] = [];
  for (const b of buf) {
    if (b === 0x28 || b === 0x29 || b === 0x5c) out.push(0x5c);
    out.push(b);
  }
  return Buffer.from(out);
}

function assemble(objects: Buffer[]): Buffer {
  const parts: Buffer[] = [Buffer.from("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n", "latin1")];
  const offsets: number[] = [];
  let length = parts[0].length;
  objects.forEach((body, i) => {
    offsets.push(length);
    const obj = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), body, Buffer.from("\nendobj\n")]);
    parts.push(obj);
    length += obj.length;
  });
  const xref = [`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`, ...offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`)].join("");
  parts.push(Buffer.from(`${xref}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${length}\n%%EOF\n`));
  return Buffer.concat(parts);
}

function stream(dict: string, data: Buffer): Buffer {
  return Buffer.concat([Buffer.from(`<< ${dict} /Length ${data.length} >>\nstream\n`), data, Buffer.from("\nendstream")]);
}

/** A4 page with the given lines in Helvetica 11pt; with `qrPayload`, a Swiss QR Code in the payment part (46 mm). */
export function makeTextPdf(lines: string[], opts: { qrPayload?: string } = {}): Buffer {
  const qr = opts.qrPayload ? swissQrGray(opts.qrPayload) : null;
  const content = Buffer.concat([
    Buffer.from("BT /F1 11 Tf 14 TL 56 780 Td\n"),
    ...lines.map((l) => Buffer.concat([Buffer.from("("), escapePdfString(encodeWinAnsi(l)), Buffer.from(") Tj T*\n")])),
    Buffer.from("ET"),
    Buffer.from(qr ? "\nq 130 0 0 130 400 60 cm /Im1 Do Q" : ""),
  ]);
  return assemble([
    Buffer.from("<< /Type /Catalog /Pages 2 0 R >>"),
    Buffer.from("<< /Type /Pages /Kids [3 0 R] /Count 1 >>"),
    Buffer.from(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >>${qr ? " /XObject << /Im1 6 0 R >>" : ""} >> /Contents 5 0 R >>`),
    Buffer.from("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"),
    stream("", content),
    ...(qr ? [stream(`/Type /XObject /Subtype /Image /Width ${qr.size} /Height ${qr.size} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode`, zlib.deflateSync(qr.pixels))] : []),
  ]);
}

/**
 * A Swiss QR Code as 8-bit grayscale pixels: error correction M, quiet zone,
 * and the Swiss cross in the centre as the standard prescribes (7 mm of 46 mm).
 */
export function swissQrGray(payload: string, modulePx = 4): { pixels: Buffer; size: number } {
  const qr = QRCode.create(payload, { errorCorrectionLevel: "M" });
  const n = qr.modules.size;
  const quiet = 4;
  const size = (n + 2 * quiet) * modulePx;
  const px = Buffer.alloc(size * size, 255);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++)
      if (qr.modules.get(y, x))
        for (let dy = 0; dy < modulePx; dy++) for (let dx = 0; dx < modulePx; dx++) px[((y + quiet) * modulePx + dy) * size + (x + quiet) * modulePx + dx] = 0;
  const c = Math.round(size / 2);
  const half = Math.round((size * 7) / 46 / 2);
  for (let y = c - half; y < c + half; y++) for (let x = c - half; x < c + half; x++) px[y * size + x] = 0;
  const arm = Math.round(half * 0.6);
  const bar = Math.round(half * 0.2);
  for (let a = c - arm; a < c + arm; a++)
    for (let b = c - bar; b < c + bar; b++) {
      px[a * size + b] = 255;
      px[b * size + a] = 255;
    }
  return { pixels: px, size };
}

/** A4 page showing one JPEG over the whole page, without any text layer. */
export function makeImagePdf(jpeg: Buffer, width: number, height: number): Buffer {
  const content = Buffer.from(`q 595 0 0 842 0 0 cm /Im1 Do Q`);
  return assemble([
    Buffer.from("<< /Type /Catalog /Pages 2 0 R >>"),
    Buffer.from("<< /Type /Pages /Kids [3 0 R] /Count 1 >>"),
    Buffer.from("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /Im1 4 0 R >> >> /Contents 5 0 R >>"),
    stream(`/Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode`, jpeg),
    stream("", content),
  ]);
}

/** Renders lines of text onto a white "scan" or "photo" with @napi-rs/canvas. */
export async function renderTextImage(
  lines: string[],
  opts: { width?: number; height?: number; format?: "jpeg" | "png"; rotate?: number; qrPayload?: string; qrEdge?: number } = {},
): Promise<{ data: Buffer; width: number; height: number }> {
  const { createCanvas, loadImage } = await import("@napi-rs/canvas");
  const width = opts.width ?? 1240;
  const height = opts.height ?? 1754;
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fdfdf8";
  ctx.fillRect(0, 0, width, height);
  ctx.save();
  if (opts.rotate) {
    ctx.translate(width / 2, height / 2);
    ctx.rotate((opts.rotate * Math.PI) / 180);
    ctx.translate(-width / 2, -height / 2);
  }
  ctx.fillStyle = "#1a1a1a";
  ctx.font = `${Math.round(width / 40)}px sans-serif`;
  const lineHeight = Math.round(width / 26);
  lines.forEach((l, i) => ctx.fillText(l, Math.round(width / 14), Math.round(width / 10) + i * lineHeight));
  if (opts.qrPayload) {
    const qr = swissQrGray(opts.qrPayload);
    const png = createCanvas(qr.size, qr.size);
    const img = png.getContext("2d").createImageData(qr.size, qr.size);
    qr.pixels.forEach((v, i) => img.data.set([v, v, v, 255], i * 4));
    png.getContext("2d").putImageData(img, 0, 0);
    const edge = opts.qrEdge ?? Math.round(width * 0.22);
    ctx.drawImage(await loadImage(await png.encode("png")), Math.round(width * 0.62), Math.round(height * 0.72), edge, edge);
  }
  ctx.restore();
  const data = opts.format === "png" ? await canvas.encode("png") : await canvas.encode("jpeg", 82);
  return { data: Buffer.from(data), width, height };
}
