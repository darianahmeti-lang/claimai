# Security Policy

ClaimAI follows a security-first architecture, built around the OWASP Top 10
and OWASP ASVS as a baseline. This document is descriptive of the current
implementation, not a certification. **ClaimAI is not ISO 27001 or SOC 2
certified.** Claims about "bank-grade" or "100% secure" are never made —
see `/security` in the app for the public-facing version of this page.

## Reporting a vulnerability

Please report suspected vulnerabilities privately to the security contact
configured via `SUPPORT_EMAIL` for your deployment, rather than opening a
public issue. Include: affected endpoint/component, reproduction steps,
and impact. We aim to acknowledge reports within 3 business days.

## Defense in depth, by layer

| Layer | Controls |
|---|---|
| Network | WAF/CDN in front of the app (see `infrastructure/cloudflare/`), private DB/storage subnets in production (see `infrastructure/terraform-aws/`) |
| Transport | TLS 1.2+ (1.3 preferred) everywhere; HSTS in production |
| Application | RBAC + tenant-scoped queries on every endpoint; Zod validation at every boundary; CSRF double-submit tokens; strict CORS allowlist; nonce-based CSP |
| Auth | Argon2id password hashing; TOTP MFA + hashed recovery codes, **mandatory for super admins and tenant admins in production** (`ADMIN_MFA_REQUIRED`, cannot be switched off there) and optionally for every member of a tenant (`Tenant.requireMfa`); an SSO login counts, as the customer's provider enforces its own factor; turning MFA off takes a current code and is refused while it is required; progressive account lockout; session revocation on password/MFA change |
| Data | Tenant isolation enforced server-side (never trusted from the client); private object storage with signed, short-lived, audited download URLs; malware scanning before any document is usable |
| AI | Structured, schema-validated output only; document/user content is always treated as untrusted data; explicit prompt-injection defenses (see `src/ai/prompts.ts`); human-in-the-loop for every consequential action |
| Operations | Structured, redacted logging; rate limiting (Redis-backed) on auth, claim creation, uploads, AI, admin API; audit log for sensitive actions; production data gate (`PRODUCTION_DATA_ALLOWED`) |

## Known, accepted trade-offs in this codebase

These are deliberate scope decisions for a pilot-stage codebase, tracked
here rather than hidden:

- **Webhook signing secrets are stored server-side in the primary database**
  (not a dedicated secrets manager/KMS). This is necessary because HMAC
  signing requires the raw secret, not a one-way hash (unlike API keys).
  Production deployments should move this to envelope encryption or a
  secrets manager — see `docs/DEPLOYMENT.md`.
- **ClamAV is disabled by default outside production**
  (`MALWARE_SCAN_PROVIDER=mock`), so local development and CI need no
  scanner. The mock detects the EICAR test file, which keeps the quarantine
  pipeline verifiably real. With `APP_ENV=production` the mock is refused
  at startup — a production deployment cannot run without a real scanner.
- **CAPTCHA on the public claim form**: Cloudflare Turnstile
  (`src/security/turnstile.ts`), verified server-side before the tenant is
  even looked up, on top of the honeypot field and the per-IP rate limit.
  Verification is skipped when `TURNSTILE_SECRET_KEY` is unset so local
  development and CI run without external credentials; in production both
  key halves are mandatory and the app refuses to start without them.
  Verification fails closed if Cloudflare cannot be reached.
- **No third-party error-tracking service is integrated.** Errors are
  emitted as redacted structured JSON (`src/lib/logger.ts`) and alarmed on
  in CloudWatch (`infrastructure/terraform-aws/cloudwatch.tf`). There is
  deliberately no half-wired `SENTRY_DSN` setting that looks like
  monitoring without being any.
- **Single sign-on is OpenID Connect only** (`FEATURE_SSO`, `docs/SSO.md`):
  no SAML, no SCIM, no single logout. Disabling a user at the identity
  provider stops new logins, but a ClaimAI session already open stays
  valid until it expires (`SESSION_TTL_HOURS`).

## Dependency & supply chain

- `npm audit --audit-level=high` is a blocking CI gate; high and critical dependency advisories fail the pipeline (see `.github/workflows/ci.yml`).
- Gitleaks runs on every PR to catch committed secrets.
- Dependencies are pinned via `package-lock.json`; review `npm audit`
  output before upgrading anything touching auth, crypto, or file
  handling.

## Security testing

- Automated tests cover: tenant isolation / IDOR (`claim-service.integration.test.ts`,
  `e2e/tenant-isolation.spec.ts`), SSRF guarding (`ssrf-guard.test.ts`),
  malware/EICAR detection (`malware-scan.test.ts`), upload content-sniffing
  (`file-validation.test.ts`), AI output schema hardening against
  prompt-injection-shaped payloads (`ai/provider.test.ts`), password
  hashing and account lockout (`auth-service.integration.test.ts`), and
  the claim status state machine (`claim-workflow.test.ts`).
- Before every production deploy, run through `docs/SECURITY_CHECKLIST.md`.

See also: `docs/THREAT_MODEL.md`, `docs/ARCHITECTURE.md`, `docs/privacy/`.
