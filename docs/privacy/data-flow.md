# Data Flow Overview

```
Claimant / Customer (browser)
   │  HTTPS
   ▼
WAF / CDN  (infrastructure/cloudflare/)
   │
   ▼
Application (Next.js) ── private network ──► PostgreSQL (claim/user/audit data)
   │                                          │
   │                                          ▼
   │                                    Object Storage (documents, private bucket)
   │
   ├──► AI Provider (mock by default; OpenAI/Anthropic/Azure OpenAI if configured)
   │     Data sent: claim type, date, location, amount and description, the
   │     linked policy's number/product/period/status, extracted document
   │     text and — for photos and scanned PDFs — the images. Never the
   │     claimant's name, e-mail, phone or address fields. OpenAI requests
   │     set store=false. See AI_PROVIDER_REGION and docs/AI.md.
   │
   ├──► Email Provider (mock by default; SMTP/Resend if configured)
   │     Data sent: recipient address, claim number, and the fields used
   │     in the notification template (never the full raw description in
   │     the email subject line).
   │
   └──► Webhook receivers (tenant-configured, opt-in)
         Data sent: the specific event payload (claim.created, etc.),
         HMAC-signed; SSRF-guarded outbound requests.
```

## Where data can leave Switzerland/the EU

Only through the AI provider, email provider, and cloud hosting provider —
each is a configurable, tenant-visible setting (`AI_PROVIDER_REGION`,
`Tenant.dataRegion`) and each must be listed with its actual processing
region in `subprocessors.md` before going live with real customer data.
The application itself never sends data anywhere not listed above (no
analytics/tracking scripts, no third-party fonts/CDNs load user data —
see the CSP in `src/middleware.ts`, which only permits `'self'` for
script/connect sources).

## Data at rest

- **PostgreSQL**: all structured data — claims, users, audit logs, AI run
  metadata. Encrypted at rest via the hosting provider's default
  encryption (operator-configured).
- **Object storage**: document bytes only, referenced by UUID storage key
  (never the original filename) — private bucket, encrypted at rest,
  accessed only via short-lived signed URLs.
- **Redis**: transient — background job queues and rate-limit counters.
  No claim data is durably stored here.

## This diagram in a DPIA

This document is the technical data-flow input referenced in
`dpia-template.md` §4 (Datenflüsse). It should be kept in sync with the
architecture in `../ARCHITECTURE.md` as the system evolves.
