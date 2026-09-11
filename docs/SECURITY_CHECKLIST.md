# Production Readiness / Security Checklist

Complete this before setting `PRODUCTION_DATA_ALLOWED=true` (spec §204-206,
§126). This is an operational checklist, not a compliance certification.

## Infrastructure
- [ ] HTTPS enforced everywhere (HSTS enabled)
- [ ] DNS configured, TLS certificate valid and auto-renewing
- [ ] WAF configured in front of the app (`infrastructure/cloudflare/waf-rules.md`)
- [ ] Database is on a private network, not internet-reachable
- [ ] Object storage bucket is private, versioning enabled
- [ ] Redis is on a private network
- [ ] Automated database backups configured with PITR
- [ ] Restore procedure tested at least once (`docs/BACKUP_AND_DR.md`)

## Secrets
- [ ] `SESSION_SECRET` / `CSRF_SECRET` are unique, random, and not the
      development placeholders
- [ ] All secrets are injected via a secrets manager / platform secret
      store, not committed to git or baked into the container image
- [ ] `BOOTSTRAP_SUPER_ADMIN_PASSWORD` is unset after initial bootstrap

## Email
- [ ] `EMAIL_PROVIDER` is `smtp` or `resend` with real credentials (not `mock`)
- [ ] SPF, DKIM, DMARC records configured for the sending domain
- [ ] Tenant `claimsEmail` addresses configured (production never uses
      `TEST_RECIPIENT`)
- [ ] Test email sent successfully via the Super Admin "Send test email"
      action

## Storage & documents
- [ ] `STORAGE_PROVIDER=s3` with real credentials (not `mock`)
- [ ] Malware scanning configured for real content
      (`MALWARE_SCAN_PROVIDER=clamav` with a reachable ClamAV instance, or
      an equivalent managed scanner)
- [ ] Signed URL TTL reviewed (`STORAGE_SIGNED_URL_TTL_SECONDS`)

## AI
- [ ] `AI_PROVIDER` set to a real provider with `AI_API_KEY` configured, or
      intentionally left as `mock` with stakeholders informed
- [ ] `AI_DATA_RETENTION_MODE` and `AI_PROVIDER_REGION` reviewed and
      accurately reflect the provider's actual policy/region
- [ ] AI usage quotas configured appropriately for expected volume

## Auth & access
- [ ] MFA enabled on the Super Admin account and all Tenant Admin accounts
- [ ] Password policy reviewed (`src/security/password.ts`)
- [ ] Rate limits reviewed for expected production traffic
      (`RATE_LIMIT_*` env vars)

## Billing (if applicable)
- [ ] `STRIPE_SECRET_KEY` / `STRIPE_WEBHOOK_SECRET` configured (live mode)
- [ ] Webhook endpoint registered in the Stripe dashboard and verified
      receiving events

## Privacy & legal
- [ ] Privacy Policy, Terms, DPA, Subprocessor list reviewed by legal
      counsel and published (see `docs/privacy/`)
- [ ] Data retention periods configured per tenant contract
      (`Tenant.claimRetentionDays` etc.)
- [ ] Data residency (`Tenant.dataRegion`) matches contractual commitments

## Monitoring
- [ ] `SENTRY_DSN` (or equivalent) configured for error tracking
- [ ] `/api/ready` wired into infrastructure alerting
- [ ] Alerting configured for: high 5xx rate, queue backlog, failed login
      spikes, email/AI failure spikes

## CI/CD
- [ ] CI pipeline green on the deployed commit (lint, typecheck, tests, build)
- [ ] Gitleaks / dependency audit reviewed with no unresolved high-severity
      findings

## Sign-off

Once every item above is checked and the responsible team has reviewed
this document, set `PRODUCTION_DATA_ALLOWED=true`. Record who approved
this and when (e.g., in your change management system) — this flag is the
last gate before the application will accept real customer data.
