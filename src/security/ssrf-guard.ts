import dns from "node:dns/promises";
import net from "node:net";

/**
 * SSRF protection (spec §130) for the one place this app fetches
 * user-supplied URLs: tenant-configured webhook endpoints. Blocks private,
 * loopback, link-local and cloud metadata addresses, resolves DNS itself
 * (no trusting a bare hostname) and only allows https/http on standard
 * ports.
 */

const BLOCKED_HOSTS = new Set(["localhost", "metadata.google.internal"]);
const METADATA_IPS = new Set(["169.254.169.254", "fd00:ec2::254"]);

/** IPv4 ranges no outbound request may reach (RFC 6890 special-purpose and private). */
function isBlockedIpv4(ip: string): boolean {
  const [a, b, c] = ip.split(".").map(Number);
  if (a === 0) return true; // "this network", incl. 0.0.0.0 which reaches the local host
  if (a === 10) return true;
  if (a === 127) return true;
  if (a === 169 && b === 254) return true; // link-local, incl. cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true; // 192.0.0.0/24 IETF, 192.0.2.0/24 documentation
  if (a === 192 && b === 88 && c === 99) return true; // 6to4 relay anycast
  if (a === 198 && b === 51 && c === 100) return true; // documentation
  if (a === 203 && b === 0 && c === 113) return true; // documentation
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmark network
  if (a >= 224) return true; // multicast, reserved, broadcast
  return false;
}

/**
 * The eight 16-bit groups of an IPv6 address, or null. Handles "::" and a
 * trailing dotted IPv4 part ("::ffff:127.0.0.1").
 */
function ipv6Groups(ip: string): number[] | null {
  let text = ip.toLowerCase();
  const zone = text.indexOf("%");
  if (zone >= 0) text = text.slice(0, zone);
  const lastColon = text.lastIndexOf(":");
  const tail = text.slice(lastColon + 1);
  if (tail.includes(".")) {
    if (!net.isIPv4(tail)) return null;
    const [p, q, r, t] = tail.split(".").map(Number);
    text = `${text.slice(0, lastColon + 1)}${((p << 8) | q).toString(16)}:${((r << 8) | t).toString(16)}`;
  }
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const rest = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - head.length - rest.length;
  if (halves.length === 1 ? head.length !== 8 : missing < 1) return null;
  const groups = [...head, ...Array(halves.length === 2 ? missing : 0).fill("0"), ...rest].map((g) => Number.parseInt(g, 16));
  return groups.length === 8 && groups.every((g) => Number.isInteger(g) && g >= 0 && g <= 0xffff) ? groups : null;
}

const v4From = (hi: number, lo: number) => `${hi >> 8}.${hi & 0xff}.${lo >> 8}.${lo & 0xff}`;

function isBlockedIpv6(ip: string): boolean {
  const g = ipv6Groups(ip);
  if (!g) return true; // cannot tell what it reaches: refuse
  const zeros = (from: number, to: number) => g.slice(from, to).every((x) => x === 0);
  if (zeros(0, 8)) return true; // :: (unspecified, reaches the local host)
  if (zeros(0, 7) && g[7] === 1) return true; // ::1
  // Addresses that carry an IPv4 address and may be routed to it:
  if (zeros(0, 5) && g[5] === 0xffff) return isBlockedIpv4(v4From(g[6], g[7])); // ::ffff:a.b.c.d (mapped)
  if (zeros(0, 4) && g[4] === 0xffff && g[5] === 0) return isBlockedIpv4(v4From(g[6], g[7])); // ::ffff:0:a.b.c.d (translated, SIIT)
  if (zeros(0, 6)) return isBlockedIpv4(v4From(g[6], g[7])); // ::a.b.c.d (compatible, deprecated)
  if (g[0] === 0x64 && g[1] === 0xff9b && zeros(2, 6)) return isBlockedIpv4(v4From(g[6], g[7])); // NAT64
  if (g[0] === 0x64 && g[1] === 0xff9b && g[2] === 1) return true; // local-use NAT64 64:ff9b:1::/48 (any embedding)
  if (g[0] === 0x2001 && g[1] === 0) return true; // Teredo 2001::/32 (tunnels to embedded IPv4)
  if (g[0] === 0x2001 && g[1] === 0xdb8) return true; // documentation
  if (g[0] === 0x100 && zeros(1, 4)) return true; // discard-only 100::/64
  if (g[0] === 0x2002) return isBlockedIpv4(v4From(g[1], g[2])); // 6to4
  if ((g[0] & 0xffc0) === 0xfe80) return true; // link-local
  if ((g[0] & 0xffc0) === 0xfec0) return true; // site-local (deprecated)
  if ((g[0] & 0xfe00) === 0xfc00) return true; // unique local, incl. fd00:ec2::254 (metadata)
  if ((g[0] & 0xff00) === 0xff00) return true; // multicast
  return false;
}

function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) return isBlockedIpv4(ip);
  if (net.isIPv6(ip)) return isBlockedIpv6(ip);
  return false;
}

/** True for an address no outbound request may connect to. */
export function isBlockedAddress(ip: string): boolean {
  if (!net.isIP(ip)) return true; // not an address we can judge: refuse
  return isPrivateIp(ip) || METADATA_IPS.has(ip);
}

export class SsrfBlockedError extends Error {
  constructor(message: string) {
    super(message);
  }
}

/** Validates a tenant-supplied URL is safe to send an outbound request to. */
export async function assertSafeOutboundUrl(rawUrl: string): Promise<URL> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new SsrfBlockedError("Invalid URL.");
  }

  if (!["http:", "https:"].includes(url.protocol)) {
    throw new SsrfBlockedError("Only http/https URLs are allowed.");
  }
  if (url.port && !["80", "443", ""].includes(url.port)) {
    throw new SsrfBlockedError("Only standard ports (80/443) are allowed.");
  }
  // WHATWG URL keeps IPv6 literals in brackets ("[::1]"); check the address itself.
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (BLOCKED_HOSTS.has(host.toLowerCase())) {
    throw new SsrfBlockedError("This host is not allowed.");
  }
  if (METADATA_IPS.has(host)) {
    throw new SsrfBlockedError("Cloud metadata addresses are not allowed.");
  }
  if (net.isIP(host) && isPrivateIp(host)) {
    throw new SsrfBlockedError("Private/internal IP addresses are not allowed.");
  }

  // Resolve DNS ourselves and re-check every returned address, mitigating
  // DNS rebinding between validation and the actual request. The caller is
  // responsible for connecting only to the addresses that were validated,
  // e.g. by passing `lookup` overrides — see jobs/webhook-delivery.ts.
  if (!net.isIP(host)) {
    const records = await dns.lookup(host, { all: true });
    for (const record of records) {
      if (isPrivateIp(record.address) || METADATA_IPS.has(record.address)) {
        throw new SsrfBlockedError("Resolved address is not allowed.");
      }
    }
  }

  return url;
}
