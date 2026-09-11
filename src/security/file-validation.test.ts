import { describe, it, expect } from "vitest";
import { validateUploadedFile, sanitizeFilename } from "@/security/file-validation";

// A real, minimal 1x1 transparent PNG (valid IHDR/IDAT/IEND chunks) so the
// magic-byte/structure sniffing in `file-type` actually recognizes it.
const MINIMAL_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

describe("file upload validation", () => {
  it("rejects a file whose content does not match an allowed type, regardless of extension", async () => {
    const fakeImage = Buffer.from("<script>alert(1)</script>");
    const result = await validateUploadedFile(fakeImage, "photo.png");
    expect(result.valid).toBe(false);
  });

  it("accepts a real PNG", async () => {
    const result = await validateUploadedFile(MINIMAL_PNG, "photo.png");
    expect(result.valid).toBe(true);
    expect(result.detectedMimeType).toBe("image/png");
  });

  it("rejects HTML/SVG masquerading as an image by extension", async () => {
    const html = Buffer.from("<html><body><script>evil()</script></body></html>");
    const result = await validateUploadedFile(html, "innocent.png");
    expect(result.valid).toBe(false);
  });

  it("rejects empty files", async () => {
    const result = await validateUploadedFile(Buffer.alloc(0), "empty.pdf");
    expect(result.valid).toBe(false);
  });

  it("sanitizes path traversal and unsafe characters out of filenames", () => {
    expect(sanitizeFilename("../../etc/passwd")).not.toContain("..");
    expect(sanitizeFilename("../../etc/passwd")).not.toContain("/");
    expect(sanitizeFilename('weird<>:"|?*name.pdf')).toMatch(/^[a-zA-Z0-9._-]+$/);
  });
});
