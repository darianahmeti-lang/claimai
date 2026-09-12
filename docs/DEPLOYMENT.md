# Deployment Guide

The production target is **AWS `eu-central-1` (Frankfurt)** on ECS Fargate.
Everything described here is provisioned by `infrastructure/terraform-aws/`
and deployed by `.github/workflows/deploy.yml`.

## Environments

| Environment | Database | Storage | Email | AI | Malware scan | Turnstile |
|---|---|---|---|---|---|---|
| Development | Local Postgres (docker-compose) | Local mock / MinIO | Mock / Mailpit | Mock | Mock (EICAR only) | Unset → skipped |
| Staging | RDS (staging instance) | Private S3 bucket | SES, sandbox or low quota | Real key, low quota | ClamAV | Real key pair |
| Production | RDS Multi-AZ, private subnet | Private S3 bucket, SSE-KMS | SES, production access | Real key | ClamAV (**enforced**) | Real key pair (**enforced**) |

**Never point a development environment at production data or credentials.**
Each environment has entirely separate secrets.

With `APP_ENV=production` the app refuses to start if any of these is true
(`src/lib/config.ts`): placeholder session/CSRF secrets, a `localhost`
database URL, `STORAGE_PROVIDER=mock`, `EMAIL_PROVIDER=mock`,
`MALWARE_SCAN_PROVIDER=mock`, missing `CLAMAV_HOST`, missing Turnstile keys,
a still-set `BOOTSTRAP_SUPER_ADMIN_PASSWORD`, a missing `AI_API_KEY` for a
real AI provider, or an `AI_MODEL` belonging to a different vendor than
`AI_PROVIDER`. This is intentional — do not route around it.

## Production topology

```
Internet
  → Cloudflare (DNS, WAF, rate limiting, Turnstile)
  → ALB (public subnets, TLS 1.3 via ACM, HTTP→HTTPS redirect)
      health check: /api/health
  → ECS Fargate, private app subnets (egress via NAT only):
      • web     — 2 tasks, 1 vCPU / 2 GB, Next.js standalone   [behind the ALB]
      • worker  — 1 task,  0.5 vCPU / 1 GB, BullMQ consumer    [no inbound path]
      • clamav  — 1 task,  0.5 vCPU / 3 GB, clamd              [Service Connect only]
      • migrate — one-off task, `prisma migrate deploy`, started by CI/CD
  → private data subnets (no internet route at all):
      • RDS PostgreSQL 16, Multi-AZ, KMS-encrypted, 14-day backups
      • ElastiCache Redis 7
  → S3 — private, versioned, SSE-KMS, reachable only by signed URLs
  → Secrets Manager — every credential, injected by the ECS agent at start
  → CloudWatch Logs + alarms → SNS
```

The web and worker run as **two separate ECS services from two separate
Docker build targets**. The worker is deliberately not attached to the load
balancer and has no port mapping: it is a queue consumer, not an HTTP
service. ClamAV is reachable only through ECS Service Connect at
`clamav:3310` from the app security group.

## One-time setup

### 1. Accounts and prerequisites

- AWS account, MFA on root, a billing alarm, and an IAM role for Terraform.
- A domain, with its DNS zone reachable (Cloudflare recommended).
- An ACM certificate for the app hostname in `eu-central-1`, DNS-validated.
- **Amazon SES production access** — request it early, it has lead time.
  Verify the sending domain and publish SPF, DKIM and DMARC records.
- A Cloudflare Turnstile key pair (dash.cloudflare.com → Turnstile).
- An AI provider account and API key (Anthropic or OpenAI).

### 2. Provision the infrastructure

```bash
cd infrastructure/terraform-aws
cp terraform.tfvars.example terraform.tfvars   # git-ignored; fill it in
terraform init
terraform plan  -var="db_password=$(openssl rand -base64 32)"
terraform apply -var="db_password=<the same value>"
```

Keep `production_data_allowed = false` at this point.

### 3. Populate Secrets Manager

Terraform creates the secret container but deliberately writes **no values**,
so no credential ever passes through Terraform state or a `.tfvars` file.
Populate it once, out of band:

```bash
aws secretsmanager put-secret-value \
  --secret-id "$(terraform output -raw secrets_manager_name)" \
  --secret-string "$(cat <<'JSON'
{
  "DATABASE_URL": "postgresql://claimai_app:<password>@<rds-endpoint>:5432/claimai?sslmode=require",
  "REDIS_URL": "redis://<elasticache-endpoint>:6379",
  "SESSION_SECRET": "<openssl rand -base64 48>",
  "CSRF_SECRET": "<a different openssl rand -base64 48>",
  "AI_API_KEY": "<provider api key>",
  "SMTP_USER": "<SES SMTP username>",
  "SMTP_PASSWORD": "<SES SMTP password>",
  "TURNSTILE_SECRET_KEY": "<Cloudflare Turnstile secret key>"
}
JSON
)"
```

All eight keys must exist before the first deployment. A task whose secret
key is missing fails to start rather than booting half-configured.

`SESSION_SECRET` and `CSRF_SECRET` must be different values and must not
start with `dev-only`. `STORAGE_ACCESS_KEY_ID`/`STORAGE_SECRET_ACCESS_KEY`
are **not** in this list on purpose: the web and worker tasks reach S3
through their ECS task role, so no long-lived S3 credential exists.

### 4. DNS, TLS and the WAF

Point the app hostname at `terraform output load_balancer_dns_name` through
Cloudflare (proxied). Apply the rules in
`infrastructure/cloudflare/waf-rules.md`, with rate limiting on
`/schaden-melden` and `/api/v1/public/*`. TLS terminates at the ALB, never
in the Node process.

### 5. Configure the deployment pipeline

Set these as **repository variables** (Settings → Secrets and variables →
Actions → Variables). They are identifiers, not credentials — there are no
AWS secrets to store:

| Variable | Value from |
|---|---|
| `AWS_DEPLOY_ROLE_ARN` | `terraform output github_deploy_role_arn` |
| `ECS_CLUSTER` | `terraform output ecs_cluster_name` |
| `ECS_WEB_SERVICE` | `terraform output ecs_web_service_name` |
| `ECS_WORKER_SERVICE` | `terraform output ecs_worker_service_name` |
| `ECS_WEB_TASK_FAMILY` | `terraform output ecs_web_task_family` |
| `ECS_WORKER_TASK_FAMILY` | `terraform output ecs_worker_task_family` |
| `ECS_MIGRATE_TASK_FAMILY` | `terraform output ecs_migrate_task_family` |
| `ECR_WEB_REPOSITORY` | repository name part of `ecr_web_repository_url` |
| `ECR_WORKER_REPOSITORY` | repository name part of `ecr_worker_repository_url` |
| `ECS_SUBNET_IDS` | comma-separated `subnets` from `migrate_task_network_configuration` |
| `ECS_SECURITY_GROUP_IDS` | comma-separated `security_groups` from the same output |

While `AWS_DEPLOY_ROLE_ARN` is unset, every deploy job is skipped and the
workflow is a plain CI run — so merging to `main` is safe before AWS exists.

Optionally require a reviewer on the `production` GitHub environment; the
migrate and deploy jobs then pause for approval.

### 6. First deployment

Push to `main` (or run the workflow manually). See "Deployment pipeline"
below for what happens.

### 7. Bootstrap the first Super Admin

There is **no self-service signup**: this account is the only way into the
application. Every tenant is created by a Super Admin, who invites its first
administrator.

1. Temporarily add `BOOTSTRAP_SUPER_ADMIN_EMAIL` and
   `BOOTSTRAP_SUPER_ADMIN_PASSWORD` to the Secrets Manager document and run
   the seed **once** as a one-off ECS task (same shape as the migration
   task, with `command = ["npx","tsx","prisma/seed.ts"]`).
   With `APP_ENV=production` the seed creates only this account — never the
   demo tenant or synthetic claims.
2. Log in, enable MFA immediately, and store the recovery codes safely.
3. **Remove `BOOTSTRAP_SUPER_ADMIN_PASSWORD` from Secrets Manager** and
   restart both services. While it is set, the app refuses to start in
   production.

### 8. Verify before accepting real data

With `PRODUCTION_DATA_ALLOWED=false` the app runs normally but refuses to
persist real (non-synthetic) claim data. Use that window to verify:

- Create a test tenant, invite an admin, accept the invitation from the real
  email — this exercises SES end to end.
- **Set the tenant's `claimsEmail`.** In production, claim notifications go
  only to that address; a tenant without one silently gets no notifications
  (the claim is still recorded, with `emailStatus=FAILED`).
- Submit a test claim through the public form and confirm the Turnstile
  widget appears and blocks submission until solved.
- Upload an **EICAR test file** and confirm it is rejected — this proves
  ClamAV is actually scanning rather than waving uploads through.
- Confirm a document download URL expires after `STORAGE_SIGNED_URL_TTL_SECONDS`
  and that the bucket is unreachable without one.
- Trigger an AI analysis and check the cost in the provider's dashboard.
- **Restore a database snapshot into a separate instance**
  (`docs/BACKUP_AND_DR.md`). An untested backup is not a backup.
- Confirm an SNS alarm subscription and fire a test alarm.
- Work through `docs/SECURITY_CHECKLIST.md` and sign it off.

Then set `production_data_allowed = true`, `terraform apply`, and redeploy.

## Deployment pipeline

`.github/workflows/deploy.yml`, on every push to `main`:

```
1. ci        → the unchanged CI workflow: Gitleaks, lint, typecheck,
                unit + integration tests against real Postgres/Redis,
                production build, Playwright E2E. A failure stops here.
2. build     → docker build --target runner  → ECR (tagged with the commit SHA)
                docker build --target worker  → ECR (same tag)
3. migrate   → registers a migration task revision on the new worker image
                and runs `npx prisma migrate deploy` as a one-off Fargate
                task. Waits for it to stop, prints its log, and fails the
                workflow on a non-zero exit code — nothing is rolled out.
4. deploy    → registers new web and worker task revisions on the new images,
                updates both services, and waits for `services-stable`.
```

Authentication to AWS is via GitHub's OIDC token exchanged for a short-lived
session on a role that only this repository, on only `refs/heads/main`, may
assume. **No AWS access key exists in the repository's secrets.**

### Why the order matters

`prisma migrate deploy` runs **before** any new task is started, and step 4
then replaces *every* running task. That ordering is what keeps a process
from outliving a schema change while holding a Prisma client generated
against the previous schema — the failure mode looks like
`Unknown argument <newField>` on requests that should work, and it does not
resolve on its own.

The worker service is configured with `minimumHealthyPercent = 0` and
`maximumPercent = 100`, so old worker tasks are stopped before new ones
start: no worker from the previous revision survives the rollout. The web
service rolls with `minimumHealthyPercent = 100` to stay available, and
still ends with every task on the new revision.

Migrations must therefore be backward-compatible for the length of one
rollout: during the web service's rolling replacement, tasks on both
revisions run against the migrated schema. Add columns and tables; do not
drop or rename anything still read by the version being replaced. Split a
destructive change across two releases.

### Manual migration run

If you need to run migrations outside the pipeline:

```bash
aws ecs run-task \
  --cluster "$ECS_CLUSTER" \
  --task-definition "$ECS_MIGRATE_TASK_FAMILY" \
  --launch-type FARGATE \
  --network-configuration "awsvpcConfiguration={subnets=[$SUBNETS],securityGroups=[$SGS],assignPublicIp=DISABLED}"
```

Then **force a new deployment of both services** so no task keeps a stale
client:

```bash
aws ecs update-service --cluster "$ECS_CLUSTER" --service "$ECS_WEB_SERVICE"    --force-new-deployment
aws ecs update-service --cluster "$ECS_CLUSTER" --service "$ECS_WORKER_SERVICE" --force-new-deployment
aws ecs wait services-stable --cluster "$ECS_CLUSTER" --services "$ECS_WEB_SERVICE" "$ECS_WORKER_SERVICE"
```

Never run `prisma migrate dev` against production — it can prompt for a
destructive reset. `migrate deploy` only applies pending migrations.

## Rolling back

Application containers are stateless, so a rollback is a redeploy of an
earlier image tag.

1. **Automatic.** Both services have the ECS deployment circuit breaker
   enabled with rollback: a deployment that never reaches a steady state is
   reverted to the previous task definition without intervention.
2. **Manual, via the pipeline.** Run the *Deploy* workflow with
   `workflow_dispatch` and set `image_tag` to the commit SHA you want back.
   That path skips CI and the image build (the images already exist) and
   goes straight to migrate → roll out. Running `migrate deploy` again is a
   no-op when there is nothing pending.
3. **Manual, via the CLI.** Point both services at the previous task
   definition revision:
   ```bash
   aws ecs update-service --cluster "$ECS_CLUSTER" --service "$ECS_WEB_SERVICE" \
     --task-definition "${ECS_WEB_TASK_FAMILY}:<previous-revision>"
   ```

**A rollback never reverses a migration.** The schema stays where the
forward migration left it; that is safe precisely because migrations are
additive. If a schema change genuinely has to be undone, write a new
forward-only migration and deploy it. Never run `prisma migrate reset`
against production.

## Health checks and monitoring

- `GET /api/health` — liveness only, touches no dependency. Used by the ALB
  target group and the container health check, so a database blip cannot
  trigger a restart storm.
- `GET /api/ready` — readiness: verifies Postgres and Redis and returns
  `503` if either is down. Point **external** uptime monitoring at this one.

There is no third-party error tracker. Errors are structured JSON on
stdout/stderr, redacted of credentials, tokens and claim free text
(`src/lib/logger.ts`), shipped to CloudWatch Logs and alarmed on by the
metric filters in `infrastructure/terraform-aws/cloudwatch.tf`:
application errors (web and worker), ALB 5xx, unhealthy targets, worker or
ClamAV not running, RDS free storage, and Redis evictions. All of them
publish to one SNS topic.

Note that an email SNS subscription must be **confirmed** by clicking the
link AWS sends, or every alarm is silently dropped.

## Backups

RDS automated backups are retained for 14 days with deletion protection on
in production. See `docs/BACKUP_AND_DR.md` for the restore procedure, and
actually run it before go-live.

## Stripe (optional, off by default)

Self-serve billing is disabled (`FEATURE_STRIPE=false`,
`BILLING_PROVIDER=mock`). To enable it, set `STRIPE_SECRET_KEY`,
`STRIPE_WEBHOOK_SECRET` and the price IDs, and point the Stripe dashboard
webhook at `/api/webhooks/stripe`.

## Building locally

```bash
docker build --target runner -t claimai:local .
docker build --target worker -t claimai-worker:local .
```

Do **not** wrap `npm run build` with `dotenv-cli` or otherwise pre-export
`.env` into the shell: that forces `NODE_ENV=development` into a production
build and produces confusing, route-varying prerender crashes. Next.js
loads `.env` itself and protects `NODE_ENV` when it does. `.env` is excluded
from the Docker build context, so the Docker and CI paths are unaffected.
