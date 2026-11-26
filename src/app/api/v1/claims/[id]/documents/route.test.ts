import { describe, it, expect, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * S6 (docs/SECURITY_AUDIT.md): an upload request is refused by its declared
 * size before the body is read or anyone is authenticated, so an oversized
 * body never reaches memory.
 */
const requireTenantContext = vi.fn();
vi.mock("@/server/tenant-context", async (orig) => ({
  ...(await orig<typeof import("@/server/tenant-context")>()),
  requireTenantContext: (...args: unknown[]) => requireTenantContext(...args),
}));

const { POST } = await import("@/app/api/v1/claims/[id]/documents/route");

function upload(contentLength: string | null) {
  const headers = new Headers({ "content-type": "multipart/form-data; boundary=x" });
  if (contentLength !== null) headers.set("content-length", contentLength);
  return POST(new NextRequest("http://localhost/api/v1/claims/c/documents", { method: "POST", headers, body: "--x--" }), {
    params: Promise.resolve({ id: "00000000-0000-0000-0000-000000000000" }),
  });
}

describe("document upload size guard", () => {
  it("answers 413 for a declared size above 100 MB without reading the body", async () => {
    const res = await upload(String(100 * 1024 * 1024 + 1));
    expect(res.status).toBe(413);
    expect(requireTenantContext).not.toHaveBeenCalled();
  });

  it("answers 411 when no size is declared", async () => {
    const res = await upload(null);
    expect(res.status).toBe(411);
    expect(requireTenantContext).not.toHaveBeenCalled();
  });
});
