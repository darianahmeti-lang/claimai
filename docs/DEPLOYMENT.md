# Deployment Guide

## Environments

| Environment | Database | Storage | Email | AI | Stripe |
|---|---|---|---|---|---|
| Development | Local Postgres (docker-compose) | Local mock / MinIO | Mock / Mailpit | Mock | Mock |
| Staging | Managed Postgres (staging instance) | Real S3/MinIO bucket | Real SMTP/Resend test mode | Real key, low quota | Stripe test mode |
| Production | Managed Postgres, private network | Real S3, private bucket | Real transactional provider | Real key | Stripe live mode |

**Never point a development environment at production data or credentials.**
Each environment has entirely separate secrets (§60 in the original spec).

## Recommended production topology

```
Internet
  -> DNS / CDN (Cloudflare or equivalent)
  -> WAF (see infrastructure/cloudflare/waf-rules.md)
  -> Rate limiting (WAF-level, backstopped by application-level limits)
  -> Load balancer / reverse proxy (TLS termination)
  -> Application containers (this repo's Docker image) — private subnet
  -> Background worker container(s) — private subnet
  -> PostgreSQL — private subnet, never internet-reachable
  -> Object storage — private bucket, signed URLs only
  -> Redis — private subnet
```

See `infrastructure/terraform-aws/` for an illustrative (not
production-hardened-out-of-the-box) AWS example of this shape: VPC with
public ALB subnet, private app subnet, private DB subnet, S3 private
bucket, Secrets Manager, KMS.

## Steps

### 1. Provision infrastructure
- PostgreSQL 16 (managed service recommended), private network only.
- Redis 7 (managed service recommended).
- S3-compatible object storage, private bucket, versioning enabled.
- A secrets manager (AWS Secrets Manager, GCP Secret Manager, Vault, ...).

### 2. Configure environment variables
Copy `.env.example`, fill in every value for the target environment, and
load it via your platform's secret injection (never commit a real `.env`).
See that file for the full list; key production-only requirements:

- `APP_ENV=production`
- `SESSION_SECRET` / `CSRF_SECRET`: `openssl rand -base64 48`, unique per environment
- `STORAGE_PROVIDER=s3` with real credentials
- `EMAIL_PROVIDER=smtp` (or `resend`) with real credentials
- `PRODUCTION_DATA_ALLOWED=false` **until** `docs/SECURITY_CHECKLIST.md` is complete

The app fails fast at startup (`src/lib/config.ts`) if production
configuration is insecure or incomplete — this is intentional.

### 3. Database
```
npx prisma migrate deploy
```
Never use `prisma migrate dev` against production — it can prompt for
destructive resets. `migrate deploy` only applies pending migrations.

### 4. Bootstrap the first Super Admin
Set `BOOTSTRAP_SUPER_ADMIN_EMAIL` / `BOOTSTRAP_SUPER_ADMIN_PASSWORD`
temporarily, run `npm run db:seed` **once** against production, then unset
the password variable immediately. With `APP_ENV=production`, the seed
script only creates the super admin — it never creates the demo tenant or
synthetic claims (spec §111: production starts empty). MFA should be
enabled on this account before anything else.

### 5. Deploy the application
```
docker build --target runner -t claimai:latest .
docker build --target worker -t claimai-worker:latest .
```
Run both images (`claimai` for web, `claimai-worker` for the background
worker) with the same environment variables. Configure the platform health
check against `GET /api/health` (liveness) and `GET /api/ready` (readiness
— checks DB + Redis connectivity).

### 6. DNS, TLS, email deliverability
- Point your domain at the load balancer; obtain a TLS certificate (ACM,
  Let's Encrypt, or your platform's managed cert).
- Configure SPF, DKIM and DMARC records for `MAIL_FROM`'s domain — email
  providers reject/spam-fold unauthenticated mail otherwise.

### 7. WAF
Follow `infrastructure/cloudflare/waf-rules.md` to configure rate limiting
and rule-based blocking at the edge. The application remains secure even
if the WAF is bypassed (defense in depth) — the WAF reduces load and
blocks obvious abuse earlier.

### 8. Stripe (optional)
Set `BILLING_PROVIDER=stripe`, `FEATURE_STRIPE=true`,
`STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, and the price IDs. Configure
the webhook endpoint in the Stripe dashboard to point at
`/api/webhooks/stripe`.

### 9. Complete the production checklist
Work through `docs/SECURITY_CHECKLIST.md`, then set
`PRODUCTION_DATA_ALLOWED=true`. Until then, the app refuses to persist
claim data (`src/security/production-gate.ts`) — this is a deliberate
guardrail against accidentally processing real customer data on an
under-configured environment.

## Rolling back

Application containers are stateless — redeploy the previous image tag.
Database migrations are additive by default in this schema; a rollback
that requires reversing a migration should be handled with a new,
forward-only migration rather than `prisma migrate reset` in production.

## Zero-downtime notes

Run at least 2 replicas of the web container behind the load balancer.
Migrations should be run before the new application version is rolled out
(`prisma migrate deploy` as a pre-deploy step), and should avoid dropping
columns still read by the currently-running previous version during a
rolling deploy.
