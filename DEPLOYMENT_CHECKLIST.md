# Deployment Checklist & Runtime-Readiness Report

This document is the result of an actual, hands-on local runtime-readiness
check performed against `main`, not a paper exercise. It records exactly
what was started, what was verified end-to-end against real
infrastructure, what still runs against a mock provider in this sandbox
and why, real bugs found and fixed during verification, and precisely
what is still needed from you before a real cloud deployment. For the
narrative "how to deploy" guide see [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md)
— this file is the actionable checklist and honest status report that
complements it.

## Status: **Infrastructure defined in code; not yet applied to AWS**

The AWS `eu-central-1` stack — compute included — and the CI/CD pipeline
are now defined in this repository and validated locally. Nothing has
been applied to a real AWS account; see "What still needs a human" at
the end.

### Earlier status: **A — Fully locally runtime-ready**

The application starts, migrates, and runs the complete claim lifecycle
end-to-end against **real** PostgreSQL and **real** Redis, with the
background worker actually processing jobs (not simulated), and it
produces a **clean, complete production build** (`npm run build` — all 63
routes, verified across repeated runs). Three real functional bugs were
found and fixed in the process (see below). Two providers ran in **mock
mode** for this check only because the sandbox this check ran in has no
Docker daemon and no outbound package-repo access to install them
natively — not because of any code limitation. Everything required to run
them for real is already implemented behind the same provider abstraction;
it only needs infrastructure this sandbox doesn't have.

## Correction: the previous version of this document reported a false build blocker

An earlier pass of this check reported `npm run build` as broken with a
deeply-investigated but unresolved "upstream Next.js/Turbopack bug." That
conclusion was **wrong**, and the error was **not** in this codebase, in
Next.js, or in React — it was an artifact of how that check happened to
invoke the build locally: via `dotenv -e .env -- npm run build`, a
third-party tool (`dotenv-cli`) that blindly exports **every** variable
from `.env` into the process environment before Next.js starts, including
`NODE_ENV=development` (correct for local `next dev`, wrong for a
production build). Next.js's own built-in `.env` loading deliberately
protects `NODE_ENV` from exactly this — but once something else has
already forced it into the environment beforehand, Next can no longer
correct it, and a `next build` run with `NODE_ENV=development` set
produces exactly the confusing, route-varying prerender crashes
previously documented here (`Cannot read properties of null/undefined`,
spurious "unique key" warnings on Next's own internal `<meta>`/`<head>`
elements).

This was confirmed conclusively:
- `npm run build` (correct, undecorated invocation — the same one
  `package.json`, the `Dockerfile`, and `.github/workflows/ci.yml` all
  already use) succeeds cleanly, verified across **3 repeated clean
  builds** with zero prerender errors.
- Re-running the exact same flawed `dotenv -e .env --` invocation
  reproduces the crash on demand — on this Next.js version, on the latest
  16.3.5 patch, and even on the latest 16.4.0 canary — confirming the
  trigger is the injected `NODE_ENV`, not the Next.js version.
- `.env` is excluded from the Docker build context (`.dockerignore`), and
  CI never sources it either (it sets its own env vars directly) — so
  **the real build paths (Docker, CI) were never affected by this** and
  needed no fix.
- No source file, dependency version, or config was changed to fix this —
  because nothing was actually broken. Every experimental change made
  while chasing the false lead (a Next.js version bump/downgrade, a custom
  `global-error.tsx`, `next.config.ts` experimental flags) was reverted;
  this branch's only change relative to `main` is this document's
  correction itself.

**Practical takeaway for anyone testing a production build locally**: run
`npm run build` on its own (Next.js will load `.env` itself, correctly).
Do not wrap it with `dotenv-cli` or otherwise pre-export `.env`'s
`NODE_ENV` into the shell first — that is the one combination that breaks
it.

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

Everything above records the earlier **local runtime-readiness check**. It
is kept because its conclusions still hold — in particular the `NODE_ENV`
build lesson and the three bugs it found. What follows is the current
production deployment setup.

## Verification run on this branch

```
npx tsc --noEmit         # clean
npm run lint             # 0 errors, 9 pre-existing warnings (React-hooks/incompatible-library, untouched)
npm test                 # 23 test files, 167 tests, all passing (against real Postgres + Redis)
npx playwright test      # 11/11 passing (against the live app + background worker)
npm run build            # clean — 78 routes, no errors
terraform validate       # Success (AWS provider 5.100.0)
terraform fmt -check -recursive   # clean
```

`terraform plan` was **not** run against AWS: it stops at STS credential
validation, and no real AWS credentials exist in this environment. Planning
against a live account is the operator's first step (`docs/DEPLOYMENT.md` §2).

Turnstile enforcement was verified against the running application rather
than only in unit tests: with `TURNSTILE_SECRET_KEY` set, a submission to
`POST /api/v1/public/claims` with no token and one with an invalid token
both returned `403 CAPTCHA_FAILED`, and the CSP response header carried the
`frame-src`/`connect-src` entries the widget needs. With the key unset, the
full E2E suite passes unchanged — verification is genuinely skipped, not
silently passed.

The new configuration gates were each confirmed to fail without their fix:
temporarily removing the malware-scanner check, the Turnstile check and the
AI-model check turned 6 of the 13 new configuration tests red, and restoring
them turned all 13 green again.

No test was removed, weakened, or given a longer timeout to hide a
failure. No functionality was faked to make a check pass.

---

## Deployment checklist — AWS `eu-central-1` (Frankfurt)

The infrastructure is now defined end to end rather than described. This
section is the operator's checklist; `docs/DEPLOYMENT.md` is the narrative
guide, and `infrastructure/terraform-aws/README.md` documents the stack
resource by resource.

### What is provisioned by code

| Layer | Where | Notes |
|---|---|---|
| VPC, subnets, NAT, security groups | `infrastructure/terraform-aws/main.tf` | Public / private-app / private-data across 2 AZs |
| RDS PostgreSQL 16 | `main.tf` | Private, KMS-encrypted, Multi-AZ by default, 14-day backups |
| ElastiCache Redis 7 | `main.tf` | Private. **Single node** — see "Known trade-offs" below |
| S3 documents bucket | `main.tf` | Public access blocked, versioned, SSE-KMS |
| Secrets Manager | `main.tf` | Container only; Terraform writes no values |
| ALB + ACM + HTTPS | `main.tf` | TLS 1.3 policy, HTTP→HTTPS redirect, health check on `/api/health` |
| ECS cluster, web / worker / clamav services, migrate task | `ecs.tf` | Fargate; Service Connect for ClamAV |
| ECR repositories | `ecr.tf` | Scan on push, KMS-encrypted, last 20 images |
| IAM roles (execution, per-service task, GitHub deploy) | `iam.tf` | Least privilege; OIDC, no long-lived keys |
| CloudWatch log groups, metric filters, alarms, SNS | `cloudwatch.tf` | Application errors, ALB 5xx, service liveness, RDS, Redis |
| CI → build → migrate → roll out | `.github/workflows/deploy.yml` | Deployment is gated on the full CI suite |

### Sizing

| Service | Tasks | CPU / memory | Behind the ALB? |
|---|---|---|---|
| web | 2 | 1 vCPU / 2 GB | Yes |
| worker | 1 | 0.5 vCPU / 1 GB | **No** — no port mapping, no target group |
| clamav | 1 | 0.5 vCPU / 3 GB | No — Service Connect only (`clamav:3310`) |
| migrate | on demand | 0.5 vCPU / 1 GB | No — runs once and exits |

ClamAV needs ~3 GB because `clamd` holds the whole signature database in
memory; below that it is OOM-killed shortly after start.

### Required environment variables

Injected by the ECS task definitions (`ecs.tf`). Non-secret values are
plain `environment` entries; the eight below come from Secrets Manager and
never appear in a task definition or a Terraform diff.

**From Secrets Manager** (JSON keys of one secret):
`DATABASE_URL` · `REDIS_URL` · `SESSION_SECRET` · `CSRF_SECRET` ·
`AI_API_KEY` · `SMTP_USER` · `SMTP_PASSWORD` · `TURNSTILE_SECRET_KEY`

All eight must exist before the first deployment — a task with a missing
secret key fails to start rather than booting half-configured.

**Plain configuration**: `NODE_ENV=production`, `APP_ENV=production`,
`APP_URL`, `APP_NAME`, `PRODUCTION_DATA_ALLOWED`, `STORAGE_PROVIDER=s3`,
`STORAGE_REGION`, `STORAGE_BUCKET`, `STORAGE_FORCE_PATH_STYLE=false`,
`STORAGE_SIGNED_URL_TTL_SECONDS`, `MALWARE_SCAN_PROVIDER=clamav`,
`CLAMAV_HOST=clamav`, `CLAMAV_PORT=3310`, `EMAIL_PROVIDER=smtp`,
`MAIL_FROM`, `SUPPORT_EMAIL`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`,
`AI_PROVIDER`, `AI_MODEL`, `AI_DATA_RETENTION_MODE`, `AI_PROVIDER_REGION`,
`BILLING_PROVIDER=mock`, `TURNSTILE_SITE_KEY`, `CORS_ALLOWED_ORIGINS`,
`LOG_LEVEL`, and the `FEATURE_*` flags.

**Deliberately unset in production**:
- `STORAGE_ACCESS_KEY_ID` / `STORAGE_SECRET_ACCESS_KEY` — the tasks reach S3
  through their IAM task role, so no long-lived S3 credential exists.
- `TEST_RECIPIENT` — production always sends to the tenant's own
  `claimsEmail`; the code ignores this variable under `APP_ENV=production`.
- `BOOTSTRAP_SUPER_ADMIN_PASSWORD` — after the one-time bootstrap. While it
  is set, the app refuses to start.

### Startup gates (fatal under `APP_ENV=production`)

`src/lib/config.ts` refuses to start on any of: a `dev-only` session or CSRF
secret · a `localhost` database URL · `STORAGE_PROVIDER=mock` ·
`EMAIL_PROVIDER=mock` · `MALWARE_SCAN_PROVIDER=mock` · `CLAMAV_HOST` missing
while ClamAV is selected · missing `TURNSTILE_SITE_KEY`/`TURNSTILE_SECRET_KEY` ·
a still-set `BOOTSTRAP_SUPER_ADMIN_PASSWORD` · a missing `AI_API_KEY` for a
real AI provider · missing Stripe keys while Stripe billing is on.

`AI_MODEL` is validated in **every** environment: a model id belonging to a
different vendor than `AI_PROVIDER` is a startup error, not a runtime
surprise. Leaving it unset picks the selected provider's own default.

`PRODUCTION_DATA_ALLOWED=false` is *not* fatal — the app runs but refuses to
persist real (non-synthetic) claim data (`src/security/production-gate.ts`).
That is the intended state until `docs/SECURITY_CHECKLIST.md` is signed off.

### Deployment order (non-negotiable)

```
CI (lint, typecheck, Gitleaks, tests, build, E2E)
  → build + push web and worker images, tagged with the commit SHA
    → `prisma migrate deploy` as a one-off ECS task; non-zero exit stops here
      → roll web and worker onto the new images
        → wait for services-stable
```

**Migration first, then a full replacement of every running task.** The
worker service uses `minimumHealthyPercent = 0` / `maximumPercent = 100`, so
old worker tasks are stopped before new ones start; the web service rolls
with `minimumHealthyPercent = 100` and still ends with every task on the new
revision. Nothing survives the migration holding a Prisma client generated
against the previous schema — the failure mode that causes is
`Unknown argument <newField>` on requests that should work, and it does not
resolve on its own.

Because the web service replaces tasks gradually, a migration must stay
backward-compatible for the length of one rollout: add columns and tables,
never drop or rename something the version being replaced still reads. Split
destructive changes across two releases.

### Rollback

1. **Automatic** — the deployment circuit breaker is enabled with rollback on
   both services; a deployment that never stabilises reverts itself.
2. **Pipeline** — run the *Deploy* workflow via `workflow_dispatch` with
   `image_tag` set to an earlier commit SHA. CI and the image build are
   skipped (those images already exist); migrate runs as a no-op and the
   rollout proceeds.
3. **CLI** — `aws ecs update-service --task-definition <family>:<revision>`.

A rollback never reverses a migration. The schema stays where the forward
migration left it, which is safe precisely because migrations are additive.
Undoing a schema change means writing a new forward-only migration. Never
`prisma migrate reset` against production.

### Monitoring

There is **no third-party error tracker**, and no configuration setting that
pretends there is. Errors are structured JSON on stdout/stderr, redacted of
credentials, tokens and claim free text (`src/lib/logger.ts`), collected by
CloudWatch Logs and alarmed on by metric filters: web errors, worker errors,
ALB 5xx, unhealthy targets, worker not running, ClamAV not running, RDS free
storage, Redis evictions. All publish to one SNS topic.

- `/api/health` — liveness, no dependency checks. Used by the ALB and the
  container health check, so a database blip cannot cause a restart storm.
- `/api/ready` — readiness, checks Postgres and Redis, returns 503. Point
  **external** uptime monitoring at this one.

An email SNS subscription must be confirmed by clicking the link AWS sends,
or every alarm is silently dropped. Confirm it, then fire a test alarm.

### Known trade-offs left in place

- **ElastiCache runs as a single node.** If Redis is lost, background jobs
  and rate limiting stop and `/api/ready` correctly reports 503. Adding a
  replica roughly doubles that line item; it is a deliberate, documented
  choice rather than an oversight.
- **The ClamAV image is `clamav/clamav:stable` from Docker Hub.** Pin a
  version and mirror it into ECR before relying on it — Fargate pulls
  anonymously and is subject to Docker Hub's rate limits.
- **CloudWatch Logs use the AWS-managed key**, not the stack's CMK. The
  logger redacts before writing.
- **A single NAT gateway.** Losing its AZ costs the app tier its egress
  (AI, SES, Turnstile). A second NAT gateway is the fix if that matters.

---

## What still needs a human

These cannot be done from the repository and are genuinely yours:

1. **AWS account** — MFA on root, billing alarm, a Terraform IAM role.
2. **Domain + DNS**, and an **ACM certificate** in `eu-central-1`.
3. **Amazon SES production access** — request it early; it has lead time.
   Verify the sending domain and publish SPF, DKIM and DMARC.
4. **Cloudflare** — DNS, the WAF rules in
   `infrastructure/cloudflare/waf-rules.md`, and a **Turnstile key pair**
   (production will not start without one).
5. **An AI provider account and key** (Anthropic or OpenAI), with a DPA and
   a data-retention agreement — claim documents pass through it.
6. **`terraform apply`**, then populate Secrets Manager out of band with the
   eight keys above. Nothing in this repository writes a secret value.
7. **Set the GitHub Actions repository variables** listed in
   `docs/DEPLOYMENT.md` §5. Until `AWS_DEPLOY_ROLE_ARN` is set, every deploy
   job is skipped and the workflow is a plain CI run, so merging to `main`
   is safe before AWS exists.
8. **Bootstrap the Super Admin** and remove
   `BOOTSTRAP_SUPER_ADMIN_PASSWORD` afterwards. Since self-service signup
   was removed, this account is the only way into the application.
9. **Set each tenant's `claimsEmail`.** In production, notifications go only
   there; a tenant without one silently receives none.
10. **Verify before real data**: EICAR upload rejected, Turnstile blocking,
    signed-URL expiry, a **restored database snapshot**, and a received test
    alarm. Then sign off `docs/SECURITY_CHECKLIST.md` and set
    `production_data_allowed = true`.
11. **Legal review of `docs/privacy/`** — those are templates, and every
    insurer's procurement will read them.

No production claims, compliance certifications, or legal statements are
made anywhere in this repository — see the "What's real vs. documented as a
gap" section of the [README](README.md#whats-real-vs-documented-as-a-gap)
and [`SECURITY.md`](SECURITY.md).
