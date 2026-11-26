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

/** A4 page with the given lines in Helvetica 11pt. */
export function makeTextPdf(lines: string[]): Buffer {
  const content = Buffer.concat([
    Buffer.from("BT /F1 11 Tf 14 TL 56 780 Td\n"),
    ...lines.map((l) => Buffer.concat([Buffer.from("("), escapePdfString(encodeWinAnsi(l)), Buffer.from(") Tj T*\n")])),
    Buffer.from("ET"),
  ]);
  return assemble([
    Buffer.from("<< /Type /Catalog /Pages 2 0 R >>"),
    Buffer.from("<< /Type /Pages /Kids [3 0 R] /Count 1 >>"),
    Buffer.from("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>"),
    Buffer.from("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"),
    stream("", content),
  ]);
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
  opts: { width?: number; height?: number; format?: "jpeg" | "png"; rotate?: number } = {},
): Promise<{ data: Buffer; width: number; height: number }> {
  const { createCanvas } = await import("@napi-rs/canvas");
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
  ctx.restore();
  const data = opts.format === "png" ? await canvas.encode("png") : await canvas.encode("jpeg", 82);
  return { data: Buffer.from(data), width, height };
}
