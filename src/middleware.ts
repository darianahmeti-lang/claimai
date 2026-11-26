import { NextResponse, type NextRequest } from "next/server";

/**
 * Edge middleware: security headers (spec §22), CORS allowlist (spec §129)
 * and CSRF double-submit check (spec §133) for state-changing requests.
 *
 * CSP uses a per-request nonce rather than 'unsafe-inline' for scripts
 * (spec §22: "keine unsafe-inline Scripts, sofern vermeidbar"). The nonce
 * is generated here, forwarded to the app via the `x-nonce` request
 * header, and Next.js automatically applies it to the inline bootstrap
 * scripts it renders — see https://nextjs.org/docs/app/guides/content-security-policy.
 * Without this, the CSP silently breaks all client-side hydration (every
 * "use client" component stops working) because the browser refuses to
 * run Next's own inline scripts.
 *
 * Kept dependency-free (no Prisma/Node-only imports) so it can run on the
 * Edge runtime.
 */

const ALLOWED_ORIGINS = (process.env.CORS_ALLOWED_ORIGINS ?? "http://localhost:3000")
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);

function buildCsp(nonce: string): string {
  // React's development build calls eval() to rebuild server-side error
  // stacks in the browser; without 'unsafe-eval' every page logs "eval() is
  // not supported in this environment". Production builds never call eval,
  // so the allowance is keyed on NODE_ENV — which `next dev` sets to
  // "development" and `next build`/`next start` to "production" — rather
  // than on APP_ENV: a staging deployment runs a production build and must
  // get the strict policy too. Anything other than an explicit
  // "development" (including "test") keeps the strict policy.
  const isDev = process.env.NODE_ENV === "development";
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self' https://challenges.cloudflare.com",
    // Cloudflare Turnstile on the public claim form renders in an iframe.
    // script-src needs no entry for it: 'strict-dynamic' extends the nonce's
    // trust to the script the widget component injects at runtime.
    "frame-src https://challenges.cloudflare.com",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
  ].join("; ");
}

/**
 * Uploaded files served for download or preview. Their route sets a CSP of
 * its own that fits the file (photos: no script at all, sandboxed); the page
 * CSP set here would replace it, because middleware headers win.
 */
const DOCUMENT_FILE_PATH = /^\/api\/v1\/claims\/[^/]+\/documents\/[^/]+\/download$/;

function applySecurityHeaders(res: NextResponse, csp: string | null) {
  if (csp) res.headers.set("Content-Security-Policy", csp);
  res.headers.set("X-Content-Type-Options", "nosniff");
  res.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  res.headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()");
  res.headers.set("X-Frame-Options", "DENY");
  res.headers.set("Cross-Origin-Opener-Policy", "same-origin");
  res.headers.set("Cross-Origin-Resource-Policy", "same-origin");
  if (process.env.APP_ENV === "production") {
    res.headers.set("Strict-Transport-Security", "max-age=63072000; includeSubDomains; preload");
  }
  return res;
}

const UNSAFE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const nonce = crypto.randomUUID().replace(/-/g, "");
  const csp = buildCsp(nonce);

  // Forward the nonce to the app (Server Components / Next's own script
  // injection) via a request header.
  const forwardedHeaders = new Headers(req.headers);
  forwardedHeaders.set("x-nonce", nonce);

  // CORS handling for API routes.
  if (pathname.startsWith("/api/")) {
    const origin = req.headers.get("origin");
    if (req.method === "OPTIONS") {
      const res = new NextResponse(null, { status: 204 });
      if (origin && ALLOWED_ORIGINS.includes(origin)) {
        res.headers.set("Access-Control-Allow-Origin", origin);
        res.headers.set("Access-Control-Allow-Credentials", "true");
        res.headers.set("Access-Control-Allow-Methods", "GET,POST,PATCH,PUT,DELETE,OPTIONS");
        res.headers.set("Access-Control-Allow-Headers", "Content-Type, Authorization, X-CSRF-Token, Idempotency-Key");
      }
      return applySecurityHeaders(res, csp);
    }

    // CSRF: for cookie-authenticated, state-changing browser requests, require
    // a matching double-submit header. API-key authenticated programmatic
    // clients (Authorization: Bearer) are exempt since they are not
    // cookie-based and are not subject to CSRF.
    if (UNSAFE_METHODS.has(req.method) && !req.headers.get("authorization")) {
      const cookieToken = req.cookies.get("claimai_csrf")?.value;
      const headerToken = req.headers.get("x-csrf-token");
      // Only inbound provider callbacks (Stripe) authenticate by their own
      // signature. The tenant's webhook settings under /api/v1/tenant/webhooks
      // are cookie-authenticated and keep the CSRF check.
      const isWebhook = pathname.startsWith("/api/webhooks/");
      if (!isWebhook && (!cookieToken || !headerToken || cookieToken !== headerToken)) {
        return applySecurityHeaders(
          NextResponse.json(
            { error: { code: "CSRF_VALIDATION_FAILED", message: "Invalid or missing CSRF token." } },
            { status: 403 },
          ),
          csp,
        );
      }
    }
  }

  const res = NextResponse.next({ request: { headers: forwardedHeaders } });

  if (origin_allowed(req)) {
    const origin = req.headers.get("origin");
    if (origin) res.headers.set("Access-Control-Allow-Origin", origin);
    res.headers.set("Access-Control-Allow-Credentials", "true");
  }

  // Issue a CSRF double-submit cookie for any visitor that doesn't have one
  // yet (readable by client JS by design — it is not a secret, its value
  // just has to match the header on state-changing requests).
  if (!req.cookies.get("claimai_csrf")?.value) {
    const token = crypto.randomUUID() + crypto.randomUUID();
    res.cookies.set("claimai_csrf", token, {
      httpOnly: false,
      secure: process.env.APP_ENV === "production",
      sameSite: "lax",
      path: "/",
    });
  }

  return applySecurityHeaders(res, DOCUMENT_FILE_PATH.test(pathname) ? null : csp);
}

function origin_allowed(req: NextRequest): boolean {
  const origin = req.headers.get("origin");
  return Boolean(origin && ALLOWED_ORIGINS.includes(origin));
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
