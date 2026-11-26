import http from "node:http";
import crypto from "node:crypto";
import type { AddressInfo } from "node:net";

/**
 * A minimal OpenID Connect provider for end-to-end tests. It speaks the
 * real protocol — discovery, authorization code with PKCE (S256), state,
 * nonce, RS256-signed ID tokens, a JWKS endpoint — so the app's client code
 * runs unmodified against it. The "user" is whoever the test says signs in
 * next; there is no login form.
 */

export interface MockIdentity {
  sub?: string;
  email?: string;
  email_verified?: boolean;
  given_name?: string;
  family_name?: string;
  /** Answer the authorization request with this OAuth error instead of a code. */
  error?: string;
}

interface PendingCode {
  clientId: string;
  redirectUri: string;
  nonce: string | null;
  codeChallenge: string;
  identity: MockIdentity;
}

export interface MockOidcProvider {
  issuer: string;
  clientId: string;
  clientSecret: string;
  /** The identity the next authorization request signs in. Defaults to the login_hint. */
  signInNext(identity: MockIdentity): void;
  /** Requests the provider received, for assertions. */
  log: { path: string; params: Record<string, string> }[];
  close(): Promise<void>;
}

function base64url(input: Buffer | string) {
  return Buffer.from(input).toString("base64url");
}

export async function startMockOidcProvider(clientId = "claimai-e2e", clientSecret = "e2e-client-secret"): Promise<MockOidcProvider> {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const kid = crypto.randomUUID();
  const jwk = { ...publicKey.export({ format: "jwk" }), kid, alg: "RS256", use: "sig" };
  const codes = new Map<string, PendingCode>();
  const log: MockOidcProvider["log"] = [];
  let next: MockIdentity | null = null;
  let issuer = "";

  function signIdToken(claims: Record<string, unknown>) {
    const header = base64url(JSON.stringify({ alg: "RS256", typ: "JWT", kid }));
    const payload = base64url(JSON.stringify(claims));
    const signature = crypto.sign("RSA-SHA256", Buffer.from(`${header}.${payload}`), privateKey).toString("base64url");
    return `${header}.${payload}.${signature}`;
  }

  function json(res: http.ServerResponse, status: number, body: unknown) {
    res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
    res.end(JSON.stringify(body));
  }

  async function readForm(req: http.IncomingMessage): Promise<URLSearchParams> {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    return new URLSearchParams(Buffer.concat(chunks).toString("utf-8"));
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", issuer);
    try {
      if (req.method === "GET" && url.pathname === "/.well-known/openid-configuration") {
        return json(res, 200, {
          issuer,
          authorization_endpoint: `${issuer}/authorize`,
          token_endpoint: `${issuer}/token`,
          jwks_uri: `${issuer}/jwks`,
          response_types_supported: ["code"],
          subject_types_supported: ["public"],
          id_token_signing_alg_values_supported: ["RS256"],
          code_challenge_methods_supported: ["S256"],
          token_endpoint_auth_methods_supported: ["client_secret_post"],
          scopes_supported: ["openid", "email", "profile"],
        });
      }

      if (req.method === "GET" && url.pathname === "/jwks") {
        return json(res, 200, { keys: [jwk] });
      }

      if (req.method === "GET" && url.pathname === "/authorize") {
        const p = Object.fromEntries(url.searchParams);
        log.push({ path: "/authorize", params: p });
        const redirect = new URL(p.redirect_uri);
        if (p.client_id !== clientId || p.response_type !== "code" || p.code_challenge_method !== "S256" || !p.code_challenge) {
          return json(res, 400, { error: "invalid_request" });
        }
        const identity = next ?? { email: p.login_hint };
        next = null;
        if (p.state) redirect.searchParams.set("state", p.state);
        if (identity.error) {
          redirect.searchParams.set("error", identity.error);
        } else {
          const code = crypto.randomBytes(24).toString("base64url");
          codes.set(code, {
            clientId: p.client_id,
            redirectUri: p.redirect_uri,
            nonce: p.nonce ?? null,
            codeChallenge: p.code_challenge,
            identity,
          });
          redirect.searchParams.set("code", code);
        }
        redirect.searchParams.set("iss", issuer);
        res.writeHead(302, { location: redirect.toString() });
        return res.end();
      }

      if (req.method === "POST" && url.pathname === "/token") {
        const form = await readForm(req);
        log.push({ path: "/token", params: Object.fromEntries([...form].filter(([k]) => k !== "client_secret")) });
        const pending = codes.get(form.get("code") ?? "");
        codes.delete(form.get("code") ?? "");
        const verifier = form.get("code_verifier") ?? "";
        const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
        if (
          !pending ||
          form.get("grant_type") !== "authorization_code" ||
          form.get("client_id") !== clientId ||
          form.get("client_secret") !== clientSecret ||
          form.get("redirect_uri") !== pending.redirectUri ||
          challenge !== pending.codeChallenge
        ) {
          return json(res, 400, { error: "invalid_grant" });
        }
        const now = Math.floor(Date.now() / 1000);
        const id = pending.identity;
        const idToken = signIdToken({
          iss: issuer,
          aud: clientId,
          sub: id.sub ?? `mock|${id.email}`,
          iat: now,
          exp: now + 300,
          ...(pending.nonce ? { nonce: pending.nonce } : {}),
          ...(id.email ? { email: id.email } : {}),
          email_verified: id.email_verified ?? true,
          ...(id.given_name ? { given_name: id.given_name } : {}),
          ...(id.family_name ? { family_name: id.family_name } : {}),
        });
        return json(res, 200, {
          access_token: crypto.randomBytes(16).toString("base64url"),
          token_type: "Bearer",
          expires_in: 300,
          id_token: idToken,
        });
      }

      json(res, 404, { error: "not_found" });
    } catch (err) {
      json(res, 500, { error: "server_error", detail: String(err) });
    }
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  issuer = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  return {
    issuer,
    clientId,
    clientSecret,
    log,
    signInNext(identity) {
      next = identity;
    },
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}
