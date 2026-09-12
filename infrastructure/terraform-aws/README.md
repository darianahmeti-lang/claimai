# AWS Terraform stack — `eu-central-1` (Frankfurt)

The production infrastructure for ClaimAI: network, data tier, object
storage, secrets, load balancer, **and** the ECS Fargate compute that
actually runs the application, the background worker and the malware
scanner.

The region is pinned to `eu-central-1` by a variable validation. Moving
claim data outside the EU is a documented decision, not a variable change —
it also requires updating `docs/privacy/subprocessors.md`.

## What this provisions

**Network** (`main.tf`)
- VPC with public, private-app and private-data subnets across 2 AZs
- Internet gateway, single NAT gateway for app-tier egress
- Security groups: ALB → web (3000), app → data (5432/6379),
  app → ClamAV (3310)

**Data tier** (`main.tf`)
- RDS PostgreSQL 16 — private, KMS-encrypted, Multi-AZ by default,
  14-day backups, deletion protection in production
- ElastiCache Redis 7 — private
- S3 documents bucket — public access blocked, versioned, SSE-KMS
- KMS key with rotation enabled
- Secrets Manager container (values are **never** written by Terraform)

**Public entrypoint** (`main.tf`)
- ALB in the public subnets, TLS 1.3 policy, ACM certificate,
  HTTP→HTTPS redirect, health check on `/api/health`

**Compute** (`ecs.tf`)
- ECS Fargate cluster with Container Insights and a Service Connect namespace
- `web` service — 2 tasks, 1 vCPU / 2 GB, the only service behind the ALB
- `worker` service — 1 task, 0.5 vCPU / 1 GB, no port mapping and no load
  balancer attachment at all
- `clamav` service — 1 task, 0.5 vCPU / 3 GB, published through Service
  Connect as `clamav:3310`, reachable only from the app security group
- `migrate` task definition — one-off `prisma migrate deploy`, started by
  CI/CD, carrying only `DATABASE_URL` and no task role
- CloudWatch log group per service

**Registry** (`ecr.tf`)
- One repository per image, scan-on-push, KMS-encrypted, keeping the 20
  most recent images

**IAM** (`iam.tf`)
- Task execution role — image pull, own log streams, and exactly one
  Secrets Manager secret. No S3, no database.
- Web and worker task roles — object access inside the single documents
  bucket and the KMS key used to encrypt it, nothing else. This is why
  `STORAGE_ACCESS_KEY_ID`/`STORAGE_SECRET_ACCESS_KEY` are unset in
  production: no long-lived S3 credential exists.
- ClamAV and the migration task get **no** task role, because neither calls
  an AWS API.
- GitHub Actions OIDC provider and a deploy role scoped to one repository
  on one ref, able to push to those two ECR repositories, register task
  definitions, update those two services, run that one migration task
  family, and pass only those three roles to ECS.

**Alerting** (`cloudwatch.tf`)
- SNS topic (optional email subscription) and alarms for application error
  log lines (web and worker), ALB 5xx, unhealthy targets, worker or ClamAV
  not running, RDS free storage, and Redis evictions

## What it deliberately does not do

- **Write any secret value.** Terraform creates the Secrets Manager
  container; you populate it out of band (see `docs/DEPLOYMENT.md` §3), so
  no credential ever lands in Terraform state or a `.tfvars` file. The one
  exception is `db_password`, which RDS requires at creation — pass it with
  `-var`, never commit it.
- **Own which image is running.** The `web` and `worker` services ignore
  changes to `task_definition` and `desired_count`: CI/CD registers a new
  revision per deploy and points the service at it. Terraform owns the shape
  of the service, not its current revision. Without this, the next
  `terraform apply` would roll production back to whichever image happened
  to be current when the plan was made.
- **Configure DNS or the WAF.** Those live in Cloudflare —
  `../cloudflare/waf-rules.md`.
- **Enable GuardDuty / Security Hub.** Account-level decisions, out of scope
  for this stack.

## Notes

- CloudWatch Logs use the default AWS-managed encryption key rather than the
  stack's CMK. The application logger already redacts credentials, tokens
  and claim free text before anything is written (`src/lib/logger.ts`).
- The ClamAV image defaults to `clamav/clamav:stable` on Docker Hub. Pin a
  specific version for production and consider mirroring it into ECR —
  Fargate pulls anonymously and is subject to Docker Hub's rate limits.
- The first ClamAV boot downloads the full signature database before clamd
  answers, which is why its health check has a 5-minute start period.

## Usage

```bash
cp terraform.tfvars.example terraform.tfvars   # git-ignored
terraform init
terraform plan  -var="db_password=$(openssl rand -base64 32)"
terraform apply -var="db_password=<the same value>"
```

Then follow `docs/DEPLOYMENT.md` from step 3 onward: populate Secrets
Manager, point DNS at the ALB, set the GitHub Actions variables from
`terraform output`, and deploy.
