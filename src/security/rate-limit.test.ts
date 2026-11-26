import { describe, it, expect } from "vitest";
import { clientIpFromHeaders, consumeOnce } from "@/security/rate-limit";

describe("clientIpFromHeaders", () => {
  const h = (xff?: string, real?: string) => {
    const headers = new Headers();
    if (xff) headers.set("x-forwarded-for", xff);
    if (real) headers.set("x-real-ip", real);
    return headers;
  };

  it("takes the address the trusted proxy appended, not the client-chosen first entry", () => {
    // Client sends a fake value; the load balancer appends the real peer.
    expect(clientIpFromHeaders(h("6.6.6.6, 203.0.113.9"), 1)).toBe("203.0.113.9");
    expect(clientIpFromHeaders(h("6.6.6.6, 203.0.113.9, 10.0.0.2"), 2)).toBe("203.0.113.9");
  });

  it("cannot be steered by sending more entries than there are proxies", () => {
    const ips = ["1.1.1.1", "2.2.2.2", "3.3.3.3"].map((fake) => clientIpFromHeaders(h(`${fake}, 198.51.100.7`), 1));
    expect(new Set(ips)).toEqual(new Set(["198.51.100.7"]));
  });

  it("ignores the header when no proxy is trusted", () => {
    expect(clientIpFromHeaders(h("6.6.6.6", "192.0.2.1"), 0)).toBe("192.0.2.1");
    expect(clientIpFromHeaders(h(), 1)).toBe("unknown");
  });
});

describe("consumeOnce", () => {
  it("accepts a key once within its lifetime", async () => {
    const key = `test:${Math.random()}`;
    expect(await consumeOnce(key, 60)).toBe(true);
    expect(await consumeOnce(key, 60)).toBe(false);
  });
});
