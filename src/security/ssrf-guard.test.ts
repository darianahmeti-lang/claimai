import { describe, it, expect, vi } from "vitest";
import { assertSafeOutboundUrl, isBlockedAddress, SsrfBlockedError } from "@/security/ssrf-guard";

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

/**
 * S13 (docs/SECURITY_AUDIT.md): addresses that reach internal hosts although
 * they do not look private at first sight. A tenant admin controls the
 * webhook URL and can point its DNS name at any of these.
 */
describe("SSRF guard: disguised internal addresses", () => {
  it.each([
    ["::ffff:127.0.0.1", "IPv4-mapped loopback"],
    ["::ffff:7f00:1", "IPv4-mapped loopback, hex form"],
    ["::ffff:169.254.169.254", "IPv4-mapped metadata address"],
    ["::ffff:10.1.2.3", "IPv4-mapped private"],
    ["::", "unspecified address (reaches the local host)"],
    ["::127.0.0.1", "IPv4-compatible loopback"],
    ["64:ff9b::a00:1", "NAT64 to 10.0.0.1"],
    ["2002:7f00:1::", "6to4 of 127.0.0.1"],
    ["ff02::1", "multicast"],
    ["fec0::1", "site-local"],
    ["0.0.0.0", "unspecified IPv4"],
    ["198.18.0.1", "benchmark network"],
    ["224.0.0.1", "multicast IPv4"],
    ["255.255.255.255", "broadcast"],
    ["::ffff:0:127.0.0.1", "IPv4-translated (SIIT) loopback"],
    ["64:ff9b:1::a00:1", "local-use NAT64"],
    ["2001:0:4136:e378:8000:63bf:3fff:fdd2", "Teredo"],
    ["2001:db8::1", "documentation"],
    ["100::1", "discard-only"],
    ["198.51.100.7", "documentation IPv4"],
    ["203.0.113.7", "documentation IPv4"],
    ["192.88.99.1", "6to4 relay"],
    ["192.0.2.10", "documentation IPv4"],
    ["FE80::1%eth0", "link-local with zone id, upper case"],
    ["not-an-ip::zz", "unparsable"],
  ])("blocks %s (%s)", (ip) => {
    expect(isBlockedAddress(ip)).toBe(true);
  });

  it.each(["8.8.8.8", "1.1.1.1", "192.0.78.9", "192.0.32.10", "2001:4860:4860::8888", "2a00:1450:4001:80b::200e", "::ffff:8.8.8.8", "64:ff9b::808:808"])("allows the public address %s", (ip) => {
    expect(isBlockedAddress(ip)).toBe(false);
  });

  it("blocks IPv6 literals in URLs, with or without embedded IPv4", async () => {
    for (const url of ["http://[::1]/hook", "http://[::ffff:127.0.0.1]/hook", "http://[fd00:ec2::254]/", "http://[::]/hook"]) {
      await expect(assertSafeOutboundUrl(url), url).rejects.toThrow(SsrfBlockedError);
    }
  });

  it("blocks a host name whose DNS answer is a disguised internal address", async () => {
    const dns = await import("node:dns/promises");
    const spy = vi.spyOn(dns.default, "lookup").mockResolvedValue([{ address: "::ffff:7f00:1", family: 6 }] as never);
    try {
      await expect(assertSafeOutboundUrl("https://rebind.example.com/hook")).rejects.toThrow(SsrfBlockedError);
    } finally {
      spy.mockRestore();
    }
  });
});
