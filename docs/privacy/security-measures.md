# Technical and Organisational Measures (TOMs) — Template

> **Template** — intended to be attached to a Data Processing Agreement.
> Adapt to your actual deployed infrastructure before use; do not
> represent a control as implemented if it isn't.

## Confidentiality
- Role-based access control (RBAC) with least-privilege default roles
  (VIEWER/AUDITOR read-only; CLAIMS_AGENT scoped to claims; TENANT_ADMIN
  scoped to their own tenant only).
- Multi-tenancy enforced server-side on every data access (see
  `../ARCHITECTURE.md`).
- Passwords hashed with Argon2id; never logged or stored in plaintext.
- MFA (TOTP) available and recommended/required for administrative roles.
- Access to production infrastructure restricted to authorized personnel
  (operator-managed — document your own access control process here).

## Integrity
- All state-changing actions validated server-side (Zod schemas) and
  authorized before persistence.
- Audit log of sensitive actions, append-only.
- AI output is schema-validated before being stored or displayed — never
  rendered as raw HTML.

## Availability and resilience
- Claim creation does not depend on AI/email/storage availability
  (asynchronous processing with retry).
- Automated database backups with point-in-time recovery (operator-
  configured — see `../BACKUP_AND_DR.md`).
- Health/readiness endpoints for automated failover/restart.

## Data minimization and purpose limitation
- Only claim fields relevant to a specific AI analysis are sent to the
  configured AI provider.
- Logging redacts passwords, tokens, API keys, and raw claim
  descriptions/document content (`src/lib/logger.ts`).

## Transmission security
- TLS enforced in transit (operator-configured at the load
  balancer/CDN — see `../DEPLOYMENT.md`); HSTS enabled in production.
- Document downloads use short-lived signed URLs, never public links.

## Testing and evaluation
- Automated test suite covering tenant isolation, authorization, upload
  validation, SSRF protection, and AI output schema enforcement (see
  `../../SECURITY.md`).
- CI pipeline runs lint, typecheck, tests, dependency audit, and secret
  scanning on every change.

## Incident response
- See `../INCIDENT_RESPONSE.md` and the in-app Security Incident module.

## Subprocessor oversight
- See `subprocessors.md`.
