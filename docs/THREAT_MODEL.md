# Threat Model

Status: living document, technical input for a future formal DPIA/security
review — not a substitute for one. See `docs/privacy/dpia-template.md`.

## Threat actors

| Actor | Motivation | Primary targets |
|---|---|---|
| Anonymous internet attacker | Data theft, disruption, spam | Public claim form, auth endpoints |
| Malicious/compromised customer | Access other customers' claims, fraud | Customer portal, claim/document APIs |
| Compromised staff account | Data exfiltration, privilege escalation | Tenant admin functions, API keys |
| Malicious insider (employee of a tenant) | Unauthorized access to other tenants' data, abuse of admin rights | Tenant isolation boundary, audit log |
| Prompt-injection via uploaded documents | Manipulate AI output, exfiltrate data, escalate privileges through AI | AI analysis pipeline |
| Compromised third-party integration (webhook receiver, AI/email provider) | Data interception, SSRF | Webhook delivery, outbound AI/email calls |
| Cloud/infra provider compromise | Mass data exposure | Database, object storage |
| Stolen API key / leaked credential | Unauthorized API access | Tenant API |

## STRIDE-style summary of key flows

### 1. Public claim submission
- **Spoofing**: anonymous by design; mitigated by per-IP rate limiting, a
  honeypot field, and Cloudflare Turnstile verified server-side before the
  tenant lookup (`src/security/turnstile.ts`, mandatory in production).
- **Tampering**: all fields server-validated with Zod; `tenantId` resolved
  server-side from `tenantSlug`, never trusted directly.
- **Repudiation**: `CLAIM_CREATED` audit log entry with source=PORTAL.
- **Information disclosure**: claim numbers are sequential but not
  guessable-to-useful (spec §71 — claim IDs used for authorization are
  UUIDs, not the human-readable claim number).
- **DoS**: per-IP rate limit (`RATE_LIMIT_CLAIM_CREATE_*`), file size/count
  caps, malware scan runs async (never blocks the request).
- **Elevation of privilege**: not applicable (no auth context).

### 2. Document upload & storage
- **Tampering**: content-sniffed (not trusted by extension/MIME header),
  stored under a random UUID key, never the original filename.
- **Information disclosure**: private bucket, signed short-TTL download
  URLs, every download authenticated + tenant-checked + audited.
- **DoS**: size caps, extension denylist for executables/HTML/SVG/JS,
  archive types rejected outright (no ZIP-bomb surface).

### 3. AI analysis
- **Tampering (prompt injection)**: document/OCR text and claim fields are
  passed in data blocks delimited by a random per-run boundary
  (`src/ai/analysis/prompts.ts`), never as instructions. The answer is
  constrained to a strict schema (`src/ai/analysis/schema.ts`) with no
  field for a decision; every value must quote its source and the quote is
  checked server-side (`verify.ts`); hidden instructions in documents are
  detected by a rule and shown as a security finding (`checks.ts`);
  coverage/decision statements and foreign IBANs, links, e-mail addresses
  and phone numbers are removed from the output (`guardrails.ts`); rules
  can only raise the recommendation. Residual risk: a manipulated
  document can still steer the free-text summary or a model finding within
  those limits — which is why the reviewer sees every source passage.
- **Elevation of privilege**: AI never calls tools, never has direct DB/file
  access, and never makes a final claim decision — every AI run requires
  an explicit human ACCEPT/OVERRIDE (`AIRun.humanDecision`).
- **Information disclosure**: data minimization — only the fields needed
  for analysis are sent to the provider; `AI_DATA_RETENTION_MODE` and
  `AI_PROVIDER_REGION` are tenant-visible settings.

### 4. Tenant isolation / multi-tenancy
- **Elevation of privilege / information disclosure**: every service
  function takes `tenantId` from the authenticated session/membership,
  never from the request body; every Prisma query is scoped by it; see
  `src/server/tenant-context.ts` and the dedicated isolation tests.
- Residual risk: a bug that omits a `tenantId` filter in a new query is
  the single highest-impact class of regression in this codebase — new
  Prisma queries touching tenant-scoped models should always be reviewed
  for this.

### 5. Webhooks (outbound)
- **SSRF**: `src/security/ssrf-guard.ts` blocks private/loopback/link-local/
  metadata addresses. Delivery (`src/services/webhook-transport.ts`)
  connects to the address it validated, never resolving the host a second
  time (DNS rebinding), and never follows redirects. Production requires
  https. See `docs/WEBHOOKS.md`.
- **Information disclosure**: payloads carry claim id, number and status
  only, never personal data; receivers fetch details through the API.
- **Tampering**: payloads are HMAC-signed with a per-webhook secret;
  receivers should verify the signature and reject stale timestamps
  (replay protection).

### 6. Billing (Stripe)
- **Tampering**: webhook signature verified via `STRIPE_WEBHOOK_SECRET`
  before any event is processed; subscription status is server-controlled,
  never settable directly by the client.
- **Repudiation**: Stripe invoice IDs are unique-constrained to prevent
  double-processing of the same event.

## Residual risks (accepted, tracked)

- No WAF is deployed in this codebase's own infrastructure — it is
  documented as required in front of production (`infrastructure/cloudflare/`)
  but the application must remain secure even if the WAF is bypassed
  (defense in depth), which is why every control above also exists at the
  application layer.
- Malware scanning defaults to a mock provider; real content scanning
  requires operator configuration (`MALWARE_SCAN_PROVIDER=clamav`).
- No SOC 2/ISO 27001 audit has been performed.
