import { describe, it, expect } from "vitest";
import { assertSafeOutboundUrl, SsrfBlockedError } from "@/security/ssrf-guard";

describe("SSRF guard", () => {
  it("blocks localhost and loopback addresses", async () => {
    await expect(assertSafeOutboundUrl("http://localhost:3000/hook")).rejects.toThrow(SsrfBlockedError);
    await expect(assertSafeOutboundUrl("http://127.0.0.1/hook")).rejects.toThrow(SsrfBlockedError);
  });

  it("blocks private IP ranges", async () => {
    await expect(assertSafeOutboundUrl("http://10.0.0.5/hook")).rejects.toThrow(SsrfBlockedError);
    await expect(assertSafeOutboundUrl("http://192.168.1.5/hook")).rejects.toThrow(SsrfBlockedError);
    await expect(assertSafeOutboundUrl("http://172.16.0.5/hook")).rejects.toThrow(SsrfBlockedError);
  });

  it("blocks the cloud metadata address", async () => {
    await expect(assertSafeOutboundUrl("http://169.254.169.254/latest/meta-data")).rejects.toThrow(SsrfBlockedError);
  });

  it("blocks non-http(s) protocols", async () => {
    await expect(assertSafeOutboundUrl("file:///etc/passwd")).rejects.toThrow(SsrfBlockedError);
    await expect(assertSafeOutboundUrl("gopher://example.com")).rejects.toThrow(SsrfBlockedError);
  });

  it("blocks non-standard ports", async () => {
    await expect(assertSafeOutboundUrl("http://example.com:8080/hook")).rejects.toThrow(SsrfBlockedError);
  });

  it("rejects malformed URLs", async () => {
    await expect(assertSafeOutboundUrl("not a url")).rejects.toThrow(SsrfBlockedError);
  });
});
