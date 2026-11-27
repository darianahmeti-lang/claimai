# ClaimAI

**AI-powered Claims Operations** — a B2B SaaS foundation for insurers,
brokers and claims teams to receive, structure, and AI-assist the review
of claim submissions, with a human always making the final decision.

> ClaimAI is designed with security and privacy controls that support
> compliance efforts (Swiss FADP/DSG, general GDPR-style principles) — it
> is **not** independently certified (no ISO 27001, no SOC 2) and does not
> itself constitute legal compliance. See `SECURITY.md` and `docs/privacy/`.

## What's in this repository

A full-stack Next.js (App Router) application: public marketing site,
public claim-submission wizard (no account needed for the policyholder),
authenticated staff app (dashboard, claim management, AI review,
settings, privacy center), and a super-admin area — backed by PostgreSQL
(Prisma), Redis-backed background
jobs (BullMQ), S3-compatible object storage, pluggable email and AI
providers, and a full security/audit layer.

**Everything listed in this README is implemented and runnable**, not a
mockup — see [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for how it
fits together, and the "What's real vs. what's a documented gap" section
below for an honest accounting of scope.

## Quick start (local development)

Requires Node.js 22+, and either Docker, or local PostgreSQL 16 + Redis 7.

```bash
git clone <this-repo>
cd claimai
npm install                 # also runs `prisma generate` via postinstall
cp .env.example .env        # edit as needed — defaults use mock providers
```

### Option A — Docker Compose (recommended, no local services needed)

```bash
docker compose up -d postgres redis minio mailpit
npx prisma migrate deploy
npm run db:seed             # creates a demo tenant + users (see output for credentials)
npm run dev                 # web app on http://localhost:3000
npm run worker              # in a second terminal — background job processor
```

Or run the whole stack (app + worker included) in containers:
```bash
docker compose up --build
```

### Option B — Local PostgreSQL/Redis

```bash
# ensure postgres and redis are running locally, then:
npm run db:migrate          # applies migrations (prompts for a migration name on schema changes)
npm run db:seed
npm run dev                 # terminal 1
npm run worker              # terminal 2
```

Open http://localhost:3000. Try:
- **Public claim form**: `/schaden-melden?tenant=demo-insurance`
- **Staff login**: `/login` — use a demo credential printed by `npm run db:seed`
- **Local outgoing mail**: with `EMAIL_PROVIDER=mock` (default), sent emails
  are written to `.local-outbox/*.html` — open them in a browser. With
  Docker Compose's Mailpit service, switch to `EMAIL_PROVIDER=smtp`,
  `SMTP_HOST=localhost`, `SMTP_PORT=1025` and view mail at
  http://localhost:8025.

## The core workflow, end to end

```
Public website → "Schaden melden" → personal data → claim details →
documents → review & confirm → submit → claim number issued →
document malware scan → text extraction → AI analysis (async) →
internal email notification → staff dashboard → claim detail →
AI result reviewed by a human (accept/override) → status updates →
customer communication → full audit trail
```

This is covered by an automated end-to-end test:
`npx playwright test e2e/claim-workflow.spec.ts`.

## Environment variables

See [`.env.example`](.env.example) for the full, commented list. Every
external integration (storage, email, AI, malware scanning, billing) has
a `mock` mode so the app runs completely offline with **zero external
credentials** — and a real provider implementation behind the same
interface, selected via env var, for production use. Key switches:

| Variable | Values | Purpose |
|---|---|---|
| `STORAGE_PROVIDER` | `mock` \| `s3` | Document storage |
| `EMAIL_PROVIDER` | `mock` \| `smtp` \| `resend` | Outgoing email |
| `AI_PROVIDER` | `mock` \| `openai` \| `anthropic` | Claim analysis |
| `MALWARE_SCAN_PROVIDER` | `mock` \| `clamav` | Document scanning (`mock` is refused in production) |
| `BILLING_PROVIDER` | `mock` \| `stripe` | Subscription billing |
| `TEST_RECIPIENT` | any email | Where new-claim notifications go in dev/staging (never used in production — see below) |
| `PRODUCTION_DATA_ALLOWED` | `true`/`false` | Gate on accepting real customer data — see `docs/SECURITY_CHECKLIST.md` |
| `TURNSTILE_SITE_KEY` / `TURNSTILE_SECRET_KEY` | Cloudflare keys | Bot verification on the public claim form (required in production, skipped when unset) |

### About the test email recipient

Set `TEST_RECIPIENT` to your own test inbox in your local, uncommitted
`.env` file if you want to receive development/staging notifications.
Do not put personal email addresses in tracked example files or source
code. The setting is read from configuration (`src/services/email-service.ts`)
— never hardcoded in application logic. In production, notifications
always go to the tenant's own configured `claimsEmail` instead. A
Super-Admin-only "Send test email" action is available at `/admin/test-email`.

## How email works

`src/emails/` abstracts the provider (`SmtpEmailProvider`, using
Nodemailer against any SMTP server / Mailpit locally; `ResendEmailProvider`
via the Resend HTTP API; `MockEmailProvider`, which writes `.html` files
to `.local-outbox/` and keeps an in-memory copy for tests). Every send is
tracked as an `EmailEvent` row with an idempotency key and retried via a
BullMQ background job on failure — a claim is never lost because email
delivery failed (staff see a "retry email" action).

## How AI works

`src/ai/` abstracts the provider: `OpenAIProvider` (primary; Structured
Outputs in strict mode, images), `AnthropicProvider` (forced tool call,
images) and `MockAIProvider` (deterministic rule-based simulation for tests
and demos, marked as such everywhere it appears). Every answer must quote
its source for each extracted value; ClaimAI checks each quote against the
claim form and the document texts, runs deterministic rule checks (missing
information, amount and date contradictions, duplicates, policy period from
master data, instructions hidden in documents), removes coverage/decision
statements and foreign contact data from the output, and only ever raises
the model's recommendation. Recommendations are next steps for a person —
there is no approve or reject. Every run is logged (`AIRun`: provider,
model, prompt version, input documents, output, tokens) and audited, and
requires an explicit human decision. Details: [`docs/AI.md`](docs/AI.md);
measured results: [`docs/AI_BENCHMARK.md`](docs/AI_BENCHMARK.md).

## Tests

```bash
npm test              # unit + integration tests (vitest) — needs Postgres + Redis reachable
npm run typecheck      # tsc --noEmit
npm run lint           # eslint
npm run test:e2e       # Playwright — needs the app running (starts it automatically if not already up)
```

Test database: create a separate database (e.g. `claimai_test`) and point
`.env.test` at it (see that file); `npm test` loads it automatically.
Integration tests cover tenant isolation, IDOR resistance, claim creation
idempotency, and the auth/lockout flow against a real Postgres instance —
not mocks — because those are the highest-stakes correctness properties
in a multi-tenant system.

E2E tests cover the full public-submission-to-staff-review workflow and
cross-tenant access control through the real HTTP + UI + background-worker
pipeline.

## Deployment

See [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) for the full guide
(infrastructure topology, environment setup, migrations, bootstrap,
WAF, Stripe, and the production checklist), and:
- [`Dockerfile`](Dockerfile) — multi-stage build producing a minimal,
  non-root `runner` image (Next.js standalone output) and a separate
  `worker` image for the background processor.
- [`docker-compose.yml`](docker-compose.yml) — full local stack
  (Postgres, Redis, MinIO, Mailpit, optional ClamAV, app, worker).
- [`infrastructure/terraform-aws/`](infrastructure/terraform-aws/) — the
  full AWS `eu-central-1` stack: VPC, private RDS/ElastiCache, private S3,
  Secrets Manager, KMS, public ALB, **and** the ECS Fargate services that
  run the web app, the background worker and ClamAV, plus the one-off
  `prisma migrate deploy` task and the GitHub Actions OIDC deploy role.
- [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) — CI →
  build → migrate → roll out, authenticating to AWS via OIDC with no
  long-lived access keys.
- [`infrastructure/cloudflare/waf-rules.md`](infrastructure/cloudflare/waf-rules.md) —
  WAF/rate-limiting configuration guide.

### Creating the first admin account

```bash
BOOTSTRAP_SUPER_ADMIN_EMAIL=you@yourcompany.com \
BOOTSTRAP_SUPER_ADMIN_PASSWORD='a-strong-unique-password' \
npm run db:seed
```
Then unset `BOOTSTRAP_SUPER_ADMIN_PASSWORD`. In `APP_ENV=production`, the
seed script only creates this account — it never creates demo data.

### Database backup & restore

See [`docs/BACKUP_AND_DR.md`](docs/BACKUP_AND_DR.md).

## API

Versioned REST API under `/api/v1/`. See
[`openapi/openapi.yaml`](openapi/openapi.yaml) for the OpenAPI 3.0 spec of
the core endpoints, or view it interactively at
https://editor.swagger.io by pasting the file contents.

Outgoing webhooks notify a customer's systems of claim events
(created, status changed, closed, AI analysis done, updated), signed with
HMAC-SHA256 and without personal data. See
[`docs/WEBHOOKS.md`](docs/WEBHOOKS.md) for events, payloads, signature
verification and retries.

A customer's own systems read claims with a tenant API key (read-only,
`Authorization: Bearer clm_…`); see [`docs/API.md`](docs/API.md).

## Security & privacy documentation

- [`SECURITY.md`](SECURITY.md) — security policy, controls by layer, known trade-offs
- [`docs/THREAT_MODEL.md`](docs/THREAT_MODEL.md)
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)
- [`docs/SECURITY_CHECKLIST.md`](docs/SECURITY_CHECKLIST.md) — production go-live gate
- [`docs/RUNBOOK.md`](docs/RUNBOOK.md), [`docs/BACKUP_AND_DR.md`](docs/BACKUP_AND_DR.md), [`docs/INCIDENT_RESPONSE.md`](docs/INCIDENT_RESPONSE.md)
- [`docs/privacy/`](docs/privacy/) — Privacy Policy, DPA, Subprocessor list,
  Retention Policy, TOMs, Data Flow, DPIA input template (**all legal
  templates — require legal review before use**)

## Sales material and demo

- [`docs/sales/`](docs/sales/) — product description, demo script with
  synthetic cases (`npm run demo:scenario`), architecture and security
  overview, pilot and business notes (German). No customers, references or
  savings figures are claimed.

## What's real vs. documented as a gap

Everything described above is implemented and tested. A few things
explicitly required by a full enterprise rollout are deliberately scoped
as **documented, not implemented**, and are called out rather than faked:
- SAML and SCIM. Single sign-on itself is implemented over OpenID Connect
  (behind `FEATURE_SSO`, see [`docs/SSO.md`](docs/SSO.md)); providers that
  only speak SAML, and automatic deprovisioning via SCIM, are not supported
- A dedicated legal-hold feature for retention (see `docs/privacy/retention-policy.md`)
- SOC 2/ISO 27001 certification (not claimed anywhere in the app or docs)

## Tech stack

Next.js 16 (App Router) · TypeScript (strict) · React 19 · Tailwind CSS 4 ·
Prisma 6 / PostgreSQL 16 · BullMQ / Redis · Argon2id · TOTP MFA ·
Zod everywhere · Vitest · Playwright · Docker.

## License

Proprietary — {{COMPANY_NAME}}. Replace this section with your actual license before distribution.
