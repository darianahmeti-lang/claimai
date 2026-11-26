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

function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    if (a === 10) return true;
    if (a === 127) return true;
    if (a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    return false;
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    if (lower === "::1") return true;
    if (lower.startsWith("fe80:")) return true;
    if (lower.startsWith("fc") || lower.startsWith("fd")) return true;
    return false;
  }
  return false;
}

/** True for an address no outbound request may connect to. */
export function isBlockedAddress(ip: string): boolean {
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
  if (BLOCKED_HOSTS.has(url.hostname.toLowerCase())) {
    throw new SsrfBlockedError("This host is not allowed.");
  }
  if (METADATA_IPS.has(url.hostname)) {
    throw new SsrfBlockedError("Cloud metadata addresses are not allowed.");
  }
  if (net.isIP(url.hostname) && isPrivateIp(url.hostname)) {
    throw new SsrfBlockedError("Private/internal IP addresses are not allowed.");
  }

  // Resolve DNS ourselves and re-check every returned address, mitigating
  // DNS rebinding between validation and the actual request. The caller is
  // responsible for connecting only to the addresses that were validated,
  // e.g. by passing `lookup` overrides — see jobs/webhook-delivery.ts.
  if (!net.isIP(url.hostname)) {
    const records = await dns.lookup(url.hostname, { all: true });
    for (const record of records) {
      if (isPrivateIp(record.address) || METADATA_IPS.has(record.address)) {
        throw new SsrfBlockedError("Resolved address is not allowed.");
      }
    }
  }

  return url;
}
