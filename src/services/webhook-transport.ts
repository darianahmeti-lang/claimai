import http from "node:http";
import https from "node:https";
import dns from "node:dns/promises";
import net from "node:net";
import crypto from "node:crypto";
import type { LookupFunction } from "node:net";
import { isProduction } from "@/lib/config";
import { assertSafeOutboundUrl, isBlockedAddress } from "@/security/ssrf-guard";

/**
 * The one outbound HTTP request a tenant controls the target of. Three
 * things keep it from reaching anything inside our network:
 *
 * - the URL is checked when the webhook is saved and again before every
 *   delivery (https only in production; no private, loopback or metadata
 *   addresses);
 * - the connection goes to the address validated here — the host name is
 *   not resolved a second time, so a DNS answer that changes between check
 *   and connect (rebinding) cannot redirect it;
 * - redirects are never followed. A 3xx is a failed delivery, not a hop to
 *   wherever the receiver points.
 *
 * Outside production a receiver on this machine is allowed, for local
 * development and the end-to-end tests.
 */

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

export class WebhookUrlNotAllowedError extends Error {}

function loopbackAllowed(hostname: string) {
  return !isProduction && LOOPBACK_HOSTS.has(hostname);
}

/** Validates a webhook URL; returns it parsed. */
export async function assertWebhookUrlAllowed(raw: string): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new WebhookUrlNotAllowedError("Die URL ist ungültig.");
  }
  if (isProduction && url.protocol !== "https:") {
    throw new WebhookUrlNotAllowedError("Webhook-URLs müssen https verwenden.");
  }
  if (url.username || url.password) {
    throw new WebhookUrlNotAllowedError("Zugangsdaten in der URL sind nicht erlaubt.");
  }
  if (loopbackAllowed(url.hostname)) return url;
  try {
    return await assertSafeOutboundUrl(raw);
  } catch {
    throw new WebhookUrlNotAllowedError("Diese Adresse ist nicht erlaubt (interne, private oder Metadaten-Adresse, oder kein Standard-Port).");
  }
}

async function resolvePinnedAddress(url: URL): Promise<{ address: string; family: 4 | 6 }> {
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const literal = net.isIP(host);
  const records = literal ? [{ address: host, family: literal }] : await dns.lookup(host, { all: true });
  if (records.length === 0) throw new WebhookUrlNotAllowedError("Der Host konnte nicht aufgelöst werden.");
  for (const r of records) {
    if (isBlockedAddress(r.address) && !loopbackAllowed(url.hostname)) {
      throw new WebhookUrlNotAllowedError("Der Host löst auf eine nicht erlaubte Adresse auf.");
    }
  }
  return { address: records[0].address, family: records[0].family === 6 ? 6 : 4 };
}

export function signWebhookBody(secret: string, timestamp: number, body: string): string {
  return crypto.createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
}

/**
 * Sends one POST and returns the response status. Throws on a refused
 * target, a connection error or a timeout; never follows redirects (Node's
 * http client does not, and nothing here does on its behalf).
 */
export async function postWebhook(
  url: URL,
  body: string,
  headers: Record<string, string>,
  timeoutMs = 10_000,
): Promise<{ status: number }> {
  const pinned = await resolvePinnedAddress(url);
  const lookup: LookupFunction = (_hostname, options, callback) => {
    if (options?.all) {
      (callback as unknown as (err: null, addresses: { address: string; family: number }[]) => void)(null, [pinned]);
    } else {
      callback(null, pinned.address, pinned.family);
    }
  };
  const client = url.protocol === "https:" ? https : http;

  return new Promise((resolve, reject) => {
    const req = client.request(
      {
        protocol: url.protocol,
        hostname: url.hostname.replace(/^\[|\]$/g, ""),
        port: url.port || undefined,
        path: `${url.pathname}${url.search}`,
        method: "POST",
        headers: { ...headers, "content-length": Buffer.byteLength(body).toString() },
        lookup,
        agent: false,
        timeout: timeoutMs,
        // Certificate is still checked against the host name, not the IP.
        ...(url.protocol === "https:" && !net.isIP(url.hostname) ? { servername: url.hostname } : {}),
      },
      (res) => {
        // The body is never read or stored: it is the receiver's, not ours.
        res.resume();
        resolve({ status: res.statusCode ?? 0 });
      },
    );
    req.on("timeout", () => req.destroy(new Error(`Zeitüberschreitung nach ${Math.round(timeoutMs / 1000)} s`)));
    req.on("error", reject);
    req.end(body);
  });
}
