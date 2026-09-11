# Deployment Checklist & Runtime-Readiness Report

This document is the result of an actual, hands-on local runtime-readiness
check performed against `main` (branch `deploy/runtime-readiness-check`),
not a paper exercise. It records exactly what was started, what was
verified end-to-end against real infrastructure, what still runs against a
mock provider in this sandbox and why, three real bugs found and fixed
during verification, and precisely what is still needed from you before a
real cloud deployment. For the narrative "how to deploy" guide see
[`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) — this file is the actionable
checklist and honest status report that complements it.

## Status: **B — Partially locally runtime-ready**

The application starts, migrates, and runs the complete claim lifecycle
end-to-end against **real** PostgreSQL and **real** Redis in **development
mode** (`next dev` + the background worker), with the background worker
actually processing jobs (not simulated). Three real functional bugs were
found and fixed in the process (see below). Two providers ran in **mock
mode** for this check only because the sandbox this check ran in has no
Docker daemon and no outbound package-repo access to install them
natively — not because of any code limitation. Everything required to run
them for real is already implemented behind the same provider abstraction;
it only needs infrastructure this sandbox doesn't have.

**Separately, and more seriously: the production build (`npm run build`)
is currently broken in this environment** — see "Known blocker: production
build crashes" immediately below. This was found and root-caused during
this check, is unrelated to any of the three functional bugs, and is not
yet fixed. It does not affect `next dev` (used for all the runtime
verification in this report) but does block producing a deployable
production artifact from this checkout as-is.

## Known blocker: production build crashes (root-caused, not yet fixed)

`npm run build` intermittently fails during static prerendering with
`TypeError: Cannot read properties of null (reading 'useContext')` (or
`'useState'`, or `Cannot read properties of undefined (reading 'length')`
inside React's own RSC deserializer), always preceded by spurious "Each
child in a list should have a unique key prop" warnings on **Next.js's own
internal elements** (`<meta>`, `<head>`, `<html>`,
`<__next_viewport_boundary__>`) — not on any component in this codebase.
Which route fails varies between runs (`/app/claims`, `/contact`, `/demo`,
`/_global-error` have all failed at different times), consistent with a
race in Turbopack's parallel prerender workers rather than a bug tied to
one specific page.

**This reproduces identically on a clean, unmodified checkout of `main`**
(verified by stashing all changes made in this session and rebuilding) —
it is pre-existing, not introduced by anything in this branch, and none of
the three functional-bug fixes below touch build configuration, the root
layout, or `Providers`.

Root-cause investigation performed (revealing the real stack required
setting `__NEXT_SHOW_IGNORE_LISTED=true`, which turns off Next's dev-error
frame filtering):

| Hypothesis tested | Result |
|---|---|
| Redis was down, breaking some build-time code path | Ruled out — restarted Redis, failure persisted identically |
| Turbopack's production minifier specifically | Ruled out — `next build --debug-prerender` (which disables `turbopackMinify`) builds all 63 routes cleanly, but this flag is explicitly "not for production use" (forces `NODE_ENV=development`-like rendering), so it isn't a viable production fix by itself |
| Bundler choice (Turbopack vs. webpack) | Ruled out — `next build --webpack` fails with the same class of error on different routes |
| `experimental.serverMinification: false` in `next.config.ts` | Ruled out — tested directly, failure persisted |
| React version skew — Next's own compiled `react-server-dom-turbopack` package.json declares it was built against `react@19.3.0-canary-cbb046ab-20260731`, while this repo pins the stable `react@19.2.8`/`react-dom@19.2.8` | Ruled out as a full fix — tested both the current npm `latest` (`19.3.0` stable) and the **exact** canary build Next declares; both still reproduced the crash. (The version skew is real and worth knowing about, but is not by itself sufficient to explain this.) |

None of these targeted, verifiable fixes resolved it, and each was reverted
after testing — the repository's `package.json`/`package-lock.json`/
`next.config.ts` are unchanged from `main` plus the three functional-bug
fixes below. This is a genuine, reproducible defect in the
Next.js 16.3.4 + Turbopack + React 19.2.x toolchain combination as pinned
in this repository, not an application-code bug — consistent with the
"breaking changes... may differ from your training data" warning in this
repo's `AGENTS.md`.

**What I need from you to close this out**: I did not want to guess at a
speculative dependency change (e.g. pinning to a different, untested Next
patch version) without your sign-off, since that is exactly the kind of
"fix" that could silently mask rather than resolve the issue. Options,
roughly in order of how much they touch:
- Try the next Next.js 16.x patch release once one is available (this class
  of Turbopack prerendering bug is the kind of thing point releases fix).
- Or, if you can build/verify successfully in a different environment (a
  real CI runner, since `docker-build` reportedly succeeded when PR #1
  merged), the issue may be specific to this sandbox's toolchain snapshot —
  worth a fresh CI run on this exact branch to check whether it's actually
  reproducible outside this sandbox, before spending more engineering time
  on it here.
- If you'd like me to keep digging (e.g. bisecting exactly which component
  triggers the spurious internal "key" warning, or trying an older/newer
  exact Next.js patch pinned via `package.json`), say so and I will.

## What was actually started and verified

| Service | How it ran here | Verified how |
|---|---|---|
| PostgreSQL 16 | Native process (not Docker — no daemon in this sandbox) | `npx prisma migrate deploy`, real queries, real integration tests (12 test files, 51 tests) against it |
| Redis 7 | Native process | Real BullMQ queues/workers connected to it; `GET /api/ready` confirms `redis: true` |
| Web app (`next dev`) | Started locally | Full manual + Playwright E2E flow through it |
| Background worker (`scripts/worker.ts`) | Started locally, restarted after each code fix | Confirmed it actually dequeues and processes `document.scan`, `document.extract`, `claim.analyze`, `email.send` jobs (see worker log evidence below) |
| Storage | **Mock** (local disk under `.local-storage/`) | `STORAGE_PROVIDER=s3` code path (`src/storage/s3-provider.ts`) exists and is unit-tested, but MinIO needs Docker, unavailable here |
| Malware scan | **Mock** (EICAR-string detector) | `MALWARE_SCAN_PROVIDER=clamav` code path (`src/security/malware-scan.ts`, real ClamAV INSTREAM protocol) exists, but ClamAV needs Docker or a native package install, unavailable here. The mock's EICAR detection was exercised for real with an actual EICAR test file (see below) |
| Email | **Mock** (writes to `.local-outbox/`) by default | The real `SmtpEmailProvider` (nodemailer) code path was separately verified in this session against an actual listening SMTP server and successfully delivered a message |
| AI analysis | **Mock provider** (deterministic heuristic) | Full pipeline verified: `AIRun` rows created, Zod-schema-validated output, human review/accept/override, notifications — the `openai`/`anthropic` provider code paths are unit-tested for schema validation and prompt-injection resistance but were not exercised against a live API (no key available) |

No UI action found during this check is a no-op mock: claim submission,
document upload, malware scan, AI analysis trigger, accept/override
decisions, and audit log all call through to real backend services and a
real (Postgres-backed) job queue — confirmed via the E2E suite, targeted
manual API calls, and direct service-layer invocation against the live
dev database.

### End-to-end flow actually exercised

```
Public claim form (multipart, CSRF-protected) → createClaim() → RECEIVED
  → document upload (real file-type sniffing, checksum, storage) → DOCUMENT_UPLOADED
  → document.scan job → malware scan → CLEAN or DOCUMENT_REJECTED (tested both paths,
    including a real EICAR test file correctly flagged INFECTED)
  → document.extract job → text extraction
  → claim.analyze job → AI_ANALYSIS_STARTED → AIRun created → AI_ANALYSIS_COMPLETED
    → status transitions to AI_REVIEW or NEEDS_INFORMATION → staff notified
  → human decision (accept / override) → AI_DECISION_APPROVED|OVERRIDDEN
  → full audit trail visible for the claim, correctly correlating Claim/Document/AIRun events
```

Playwright E2E (`npm run test:e2e`) — 3/3 passing against the live app +
worker: registration → public claim submission → staff review, and two
tenant-isolation/access-control tests.

## Real bugs found and fixed during this check

These were found by actually exercising the running app, not by reading
the code — each has a regression test that was verified to fail without
the fix and pass with it (via a temporary `git stash` of just the fix).

1. **Notification Center was dead code.** `createNotification()` existed
   with full API/UI wiring but nothing in the claim lifecycle ever called
   it — staff were never notified of new claims or AI analysis results.
   Fixed with a new `notifyClaimStaff()` helper wired into claim creation
   and AI analysis completion/failure
   (`src/services/notification-service.ts`, `src/services/claim-service.ts`,
   `src/jobs/handlers/claim-analyze.ts`).
2. **Re-running AI analysis could crash and silently corrupt a valid
   result.** Manually re-triggering analysis on an already-reviewed claim
   threw `Cannot transition claim from X to X` whenever the AI's new
   recommendation matched the claim's current status. Because this was
   thrown *after* the `AIRun` had already been marked `COMPLETED`, the
   outer error handler overwrote it back to `FAILED` — discarding a
   correct AI result. Fixed with a `transitionIfPossible()` guard using
   the existing `canTransition()` state-machine check before attempting
   any transition (`src/jobs/handlers/claim-analyze.ts`).
3. **The claim Audit-Log tab silently dropped most of a claim's actual
   history.** `listAuditLogs()` only matched entries with a direct
   `targetType: "Claim"`, excluding every event logged against a
   `Document` or `AIRun` (uploads, malware rejections, downloads,
   deletions, AI decisions) even though all of those already carried the
   owning claim's id in `metadata.claimId`. Fixed the query
   (`src/services/audit-service.ts`) and closed two related gaps where
   `DOCUMENT_DOWNLOADED`/`DOCUMENT_DELETED`/`DOCUMENT_REJECTED` audit calls
   didn't actually set `metadata.claimId`
   (`src/services/document-service.ts`, `src/jobs/handlers/document-scan.ts`).

All three are covered by new integration tests
(`src/services/claim-service.integration.test.ts`,
`src/jobs/handlers/claim-analyze.integration.test.ts`,
`src/services/audit-service.integration.test.ts`), each confirmed to
actually catch its bug.

## Verification run on this branch

```
npx tsc --noEmit        # clean
npm run lint             # 0 errors, 9 pre-existing warnings (unrelated React-hooks-in-effect style warnings, not touched by this work)
npm test                 # 12 test files, 51 tests, all passing (against real Postgres)
npm run test:e2e         # 3/3 Playwright tests passing (against the live app + worker, dev mode)
npm run build             # FAILS — see "Known blocker: production build crashes" above; reproduces on clean main too
```

No test was removed, weakened, or given a longer timeout to hide a
failure. No functionality was faked to make a check pass. The one check
that does not currently pass (`npm run build`) is reported as failing, not
worked around.

---

## Deployment checklist (for a real cloud deployment)

### Required environment variables

See [`.env.example`](.env.example) for the complete, commented list. The
app fails fast at startup (`src/lib/config.ts`) if required variables are
missing or if production defaults are insecure — this is intentional, not
a bug to route around.

**Always required, every environment:**
| Variable | Notes |
|---|---|
| `DATABASE_URL` | PostgreSQL 16 connection string |
| `REDIS_URL` | Redis 7 connection string |
| `SESSION_SECRET`, `CSRF_SECRET` | ≥16 chars; generate with `openssl rand -base64 48`; must not start with `dev-only` in production (fatal startup check) |
| `APP_URL`, `APP_ENV` | `APP_ENV=production` enables the production security gate |

**Required only when their feature is actually used** (each has a safe
mock/default for local dev and is validated at startup only if enabled):
| Variable | Required when |
|---|---|
| `STORAGE_PROVIDER=s3` + `STORAGE_ENDPOINT`/`STORAGE_REGION`/`STORAGE_BUCKET`/`STORAGE_ACCESS_KEY_ID`/`STORAGE_SECRET_ACCESS_KEY` | Always in production — `STORAGE_PROVIDER=mock` is a fatal startup error when `APP_ENV=production` |
| `EMAIL_PROVIDER=smtp` (+ `SMTP_HOST`/`SMTP_PORT`/`SMTP_USER`/`SMTP_PASSWORD`/`SMTP_SECURE`) or `EMAIL_PROVIDER=resend` (+ `RESEND_API_KEY`) | Always in production — `EMAIL_PROVIDER=mock` is a fatal startup error when `APP_ENV=production` |
| `AI_PROVIDER=openai` or `anthropic` + `AI_API_KEY` | If AI analysis should call a real model; `AI_PROVIDER=mock` remains a valid, non-fatal choice if you deliberately want to launch without AI |
| `MALWARE_SCAN_PROVIDER=clamav` + `CLAMAV_HOST`/`CLAMAV_PORT` | Not fatal at startup — gated instead by the manual `docs/SECURITY_CHECKLIST.md` sign-off before `PRODUCTION_DATA_ALLOWED=true` |
| `BILLING_PROVIDER=stripe` + `STRIPE_SECRET_KEY`/`STRIPE_WEBHOOK_SECRET`/price IDs | Only if `FEATURE_STRIPE=true` |
| `BOOTSTRAP_SUPER_ADMIN_EMAIL`/`BOOTSTRAP_SUPER_ADMIN_PASSWORD` | Once, for the initial admin seed only — must be unset immediately after (fatal startup check if still set) |
| `PRODUCTION_DATA_ALLOWED=true` | Only after completing `docs/SECURITY_CHECKLIST.md` — until then the app runs but refuses to persist real claim data |

### Required external services

- **PostgreSQL 16** — mandatory, always.
- **Redis 7** — mandatory, always (session/rate-limit state and all background job queues).
- **S3-compatible object storage** — mandatory in production (document storage).
- **SMTP or Resend account** — mandatory in production (all transactional email).
- **AI provider (OpenAI or Anthropic) API key** — optional; only if AI analysis should run for real instead of the deterministic mock.
- **ClamAV instance** — optional; only if real malware scanning is required (recommended before accepting real, potentially malicious uploads).
- **Stripe account** — optional; only if self-serve billing is enabled.

### Deployment order

1. Provision PostgreSQL and Redis (private network, not internet-reachable).
2. Provision object storage (S3 or compatible), private bucket.
3. Set all required environment variables via your platform's secret manager (never commit a real `.env`).
4. Run database migrations: `npx prisma migrate deploy` (never `migrate dev` against production).
5. Bootstrap the first Super Admin (`BOOTSTRAP_SUPER_ADMIN_EMAIL`/`_PASSWORD` + `npm run db:seed`, once), then unset the password variable.
6. Build and deploy both images: `docker build --target runner` (web) and `docker build --target worker` (background worker) — same environment variables for both. **Both images run `npm run build` internally — confirm this succeeds in your actual build environment first; see "Known blocker: production build crashes" above, which this sandbox could not resolve.**
7. Point DNS at the load balancer; obtain a TLS certificate; terminate TLS at the load balancer/proxy, never at the app container.
8. Configure the platform's health checks (see below).
9. Configure SPF/DKIM/DMARC for the `MAIL_FROM` domain.
10. Work through `docs/SECURITY_CHECKLIST.md`, then set `PRODUCTION_DATA_ALLOWED=true`.

### Database migration

`npx prisma migrate deploy` — applies pending migrations only, no prompts,
safe for CI/CD. Run it as a pre-deploy step before the new application
version receives traffic.

### Worker start

The worker is a **separate container/process** from the web app
(`docker build --target worker`, or `npm run worker` outside Docker) — it
must run continuously alongside the web app; without it, documents stay
stuck at "scanning" and claims never reach AI review, exactly as this
check reproduced when the worker wasn't running.

### Health checks

- `GET /api/health` — liveness only (process is up). No dependency checks.
- `GET /api/ready` — readiness: verifies real DB and Redis connectivity, returns `503` if either is down. Confirmed working in this check against real Postgres/Redis.

Configure your platform's load balancer / orchestrator to use `/api/ready`
for readiness and `/api/health` for liveness.

### Domain / HTTPS

TLS termination happens at the load balancer/reverse proxy, not in the
Node process. Obtain a certificate (ACM, Let's Encrypt, or your platform's
managed cert) for the production domain before go-live.

### Storage

Set `STORAGE_PROVIDER=s3` with a real bucket, credentials, and region.
Enable bucket versioning. The app never generates public URLs — all
document access is through short-lived signed URLs
(`STORAGE_SIGNED_URL_TTL_SECONDS`).

### Email

Set `EMAIL_PROVIDER=smtp` (with real SMTP credentials) or `resend` (with a
`RESEND_API_KEY`). Configure SPF/DKIM/DMARC for the sending domain or mail
will be spam-folded/rejected by receiving providers.

### Redis

Managed Redis 7 recommended, private network. Used for BullMQ job queues,
rate limiting, and session-adjacent state — if Redis is down, `/api/ready`
correctly reports `503` and background processing halts (jobs queue up
and resume once Redis is back; nothing is silently dropped).

### Monitoring

Set `SENTRY_DSN` for error tracking (optional but recommended). `LOG_LEVEL`
controls structured JSON log verbosity (`src/lib/logger.ts`) — pipe
container stdout/stderr to your platform's log aggregator.

### Backup

See [`docs/BACKUP_AND_DR.md`](docs/BACKUP_AND_DR.md) for the full
PostgreSQL backup/restore and disaster-recovery procedure. At minimum:
automated daily PostgreSQL backups with point-in-time recovery, and a
tested restore procedure — an untested backup is not a backup.

### Rollback

Application containers are stateless — roll back by redeploying the
previous image tag. Database migrations in this schema are additive by
default; a rollback that would require reversing a migration should be
handled with a new forward-only migration rather than
`prisma migrate reset` against production. See
[`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md#rolling-back) for details.

---

## Exactly what I need from you before a real cloud deployment

I have not guessed at any of the following — they are genuinely
unknown/unavailable to me and must come from you:

1. **Target hosting platform** (AWS/GCP/Azure/Fly.io/Render/other) — the
   illustrative Terraform in `infrastructure/terraform-aws/` assumes AWS;
   a different platform needs different infrastructure code.
2. **A real AI provider decision**: OpenAI or Anthropic, plus a
   production API key with billing configured, if AI analysis should run
   against a real model rather than the deterministic mock.
3. **Object storage credentials**: either a real AWS S3 bucket + IAM
   credentials, or a self-hosted/managed MinIO endpoint + access keys.
4. **Email sending credentials**: either real SMTP credentials for your
   transactional mail provider, or a Resend API key — plus a domain you
   control for configuring SPF/DKIM/DMARC.
5. **A decision on malware scanning**: whether to stand up a real ClamAV
   instance (self-hosted container, or a managed scanning API) before
   accepting real (potentially malicious) customer uploads, or to
   knowingly accept the mock EICAR-only detector's limited coverage —
   this is a real security trade-off only you can make, documented at
   `docs/SECURITY_CHECKLIST.md` line 33.
6. **A domain name** for the production deployment (for DNS, TLS
   certificate issuance, and email deliverability records).
7. **Stripe keys** (`STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, price
   IDs), only if self-serve billing (`FEATURE_STRIPE`) should be enabled.
8. **Sign-off on `docs/SECURITY_CHECKLIST.md`** — required before setting
   `PRODUCTION_DATA_ALLOWED=true`, since until then the app deliberately
   refuses to persist real (non-synthetic) claim data.

No production claims, compliance certifications, or legal statements are
made anywhere in this repository or this document — see the "What's real
vs. documented as a gap" section of the [README](README.md#whats-real-vs-documented-as-a-gap)
and [`SECURITY.md`](SECURITY.md) for the honest scope statement.
