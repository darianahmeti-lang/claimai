# Architecture

## Layered structure

```
src/
  app/            Next.js routes: pages (UI) + API route handlers (thin — delegate to services)
  domain/         Pure business logic, no I/O (claim state machine, rule engine, claim numbering, Zod input schemas)
  server/         Auth/tenant context resolution, authorization helpers
  services/       Application services — orchestrate domain + repositories + external providers, wrapped in transactions
  security/       Password hashing, sessions, CSRF, rate limiting, file/malware validation, SSRF guard, production gate
  storage/        Object storage abstraction (S3 / mock)
  emails/         Email provider abstraction (SMTP / Resend / mock) + templates
  ai/             AI provider abstraction (mock / OpenAI / Anthropic), analysis pipeline (evidence check, rules, guardrails), benchmark — see docs/AI.md
  jobs/           BullMQ queues + background job handlers (separate worker process)
  components/     React UI (shadcn-style primitives + feature components)
  lib/            Config validation, Prisma client, logger, small utilities
prisma/           Schema, migrations, seed script
e2e/              Playwright end-to-end tests
docs/             This documentation
infrastructure/   Docker, Terraform (AWS example), Cloudflare WAF rules
```

Business logic never lives in React components or route handlers directly —
route handlers parse/validate input, call a service function, and format
the response. This keeps the same logic reusable from the web app, from a
background job, and from tests.

## Request flow

```
Browser / API client
  -> Edge middleware (src/middleware.ts): security headers, CSP nonce,
     CORS allowlist, CSRF check, CSRF cookie issuance
  -> Route handler (src/app/api/v1/.../route.ts): auth/tenant context,
     Zod validation, rate limiting
  -> Service (src/services/*.ts): business logic, transactions, audit log
  -> Repository access via Prisma (tenant-scoped queries only)
  -> PostgreSQL / Object Storage / Redis (queues) / AI provider / Email provider
```

## Multi-tenancy

Every tenant-scoped table carries a `tenantId` column. `requireTenantContext()`
(`src/server/tenant-context.ts`) resolves the tenant from the authenticated
session + a server-verified `Membership` row — **never** from client input.
Every service function takes `tenantId` as an explicit parameter derived
from that context, and every Prisma query filters by it. See
`docs/THREAT_MODEL.md` for how this is tested.

## Claim lifecycle

```
DRAFT -> SUBMITTED -> RECEIVED -> PROCESSING -> AI_REVIEW -> MANUAL_REVIEW -> APPROVED/REJECTED -> CLOSED -> ARCHIVED
                                        \-> NEEDS_INFORMATION -> PROCESSING (loop)
```

Enforced by `src/domain/claim-workflow.ts` — a pure state machine, no I/O,
consulted by `ClaimService.transitionClaimStatus` before any DB write.

Claim creation (`ClaimService.createClaim`) runs in a single DB transaction
(customer + policy + claim + status history) and is idempotent on a
client-supplied `idempotencyKey`. Claim creation never depends on
email/AI/storage availability — those are queued as background work
afterward (spec-driven requirement: a claim must never be lost because a
downstream integration is down).

## Document pipeline

```
Upload -> validate (size/MIME-sniff/extension) -> store (UUID key, private bucket)
       -> queue: document.scan -> malware scan -> CLEAN? -> queue: document.extract
       -> OCR/text extraction -> maybeTriggerClaimAnalysis()
```

`maybeTriggerClaimAnalysis` (in `claim-service.ts`) is the mechanism that
prevents a race between "claim submitted with attachments" and "AI analysis
already ran against zero documents": it only enqueues the `claim.analyze`
job once every attached document has reached a terminal scan/processing
state, using an atomic `aiStatus: NOT_STARTED -> QUEUED` transition so
concurrent triggers from different documents finishing at different times
never double-enqueue.

## AI analysis

`src/ai/` implements a provider-agnostic interface (`AIProvider.analyzeClaim`)
with mock/OpenAI/Anthropic implementations. Every call:
1. Builds a strict system prompt marking document/user content as
   untrusted data (`src/ai/prompts.ts`).
2. Sends only the fields needed for the analysis (data minimization).
3. Parses and validates the response against a Zod schema
   (`src/ai/schema.ts`) — anything that doesn't conform is rejected, never
   rendered or stored.
4. Persists an `AIRun` row with provider/model/promptVersion/inputDocumentIds
   for full auditability, and requires an explicit human decision
   (ACCEPTED/OVERRIDDEN) before the analysis is considered final.

## Background jobs

A dedicated worker process (`scripts/worker.ts`, run via `npm run worker`)
consumes BullMQ queues backed by Redis: `document.scan`, `document.extract`,
`claim.analyze`, `email.send`, `retention.cleanup` (daily cron),
`export.generate`, `webhook.deliver`. This keeps slow/external-dependent
work off the request path — claim creation succeeds even if AI, email, or
storage are temporarily degraded.

## Email

`src/emails/` abstracts SMTP / Resend / a local mock (writes `.html` files
to `.local-outbox/` and keeps an in-memory copy for tests). Every send is
tracked as an `EmailEvent` row (idempotency key, status, attempts) so a
retry never double-sends and a failure never loses the underlying claim —
see `EMAIL_FAILED` status handling and the manual "retry email" action in
the claim detail view.

## Security headers & CSP

`src/middleware.ts` generates a per-request nonce and forwards it via an
`x-nonce` request header, which Next.js automatically applies to its own
inline bootstrap scripts — this allows a strict `script-src 'self'
'nonce-...' 'strict-dynamic'` CSP with **no** `'unsafe-inline'`, while still
letting the app hydrate. (Omitting this step is a common way to silently
break every client component while looking secure — worth calling out
explicitly since it is easy to get subtly wrong.)
