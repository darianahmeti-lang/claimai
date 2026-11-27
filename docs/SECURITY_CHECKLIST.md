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
- [ ] Questions to claimants (Rückfragen): the answer link carries a secret
      token in the URL path (`/rueckfrage/<token>`, valid 14 days, revocable).
      Exclude or mask this path in load balancer, CDN and proxy access logs.
      The token is stored only as a hash; the sealed copy used to build the
      e-mail is erased once the e-mail is sent

## Storage & documents
- [ ] `STORAGE_PROVIDER=s3` with real credentials (not `mock`)
- [ ] Malware scanning configured for real content
      (`MALWARE_SCAN_PROVIDER=clamav` with a reachable ClamAV instance, or
      an equivalent managed scanner)
- [ ] Signed URL TTL reviewed (`STORAGE_SIGNED_URL_TTL_SECONDS`)
- [ ] Document preview (`?preview=1`) checked with the real S3 bucket: the
      signed URL must return `Content-Disposition: inline` only for PDF/JPEG/PNG
      and the bucket must not override `Content-Type`

## AI
- [ ] `AI_PROVIDER` set to a real provider with `AI_API_KEY` configured, or
      intentionally left as `mock` with stakeholders informed
- [ ] `AI_DATA_RETENTION_MODE` and `AI_PROVIDER_REGION` reviewed and
      accurately reflect the provider's actual policy/region
- [ ] AI usage quotas configured appropriately for expected volume

## Auth & access
- [ ] MFA set up on the Super Admin account and on every Tenant Admin account.
      Enforced in production (`ADMIN_MFA_REQUIRED` unset or `true`; the server
      refuses to start with `false`): an admin without MFA is sent to
      `/mfa/einrichten` and the API answers 403 until it is set up
- [ ] Each customer asked whether all their users must use MFA (Einstellungen →
      Anmeldung), or whether their SSO covers it
- [ ] Password policy reviewed (`src/security/password.ts`)
- [ ] Rate limits reviewed for expected production traffic
      (`RATE_LIMIT_*` env vars)
- [ ] `TRUSTED_PROXY_HOPS` matches the proxies in front of the app (load
      balancer only = 1, CDN + load balancer = 2). The Terraform stack
      defaults to 1; raise it to 2 only after restricting the ALB to
      Cloudflare's IP ranges. Too high lets clients choose their IP for rate
      limiting; too low makes users behind one proxy node share an IP. The
      app refuses to start in production with 0
- [ ] `SESSION_IDLE_MINUTES` agreed with each customer (default 60)
- [ ] Offboarding agreed with each customer: a tenant admin deactivates leavers
      under Einstellungen → Benutzer (access ends with the next request)
- [ ] API keys: each customer knows that keys expire (30–365 days) and who
      renews them

## Single sign-on (if offered)
- [ ] `FEATURE_SSO=true` only once a customer's connection is set up (`docs/SSO.md`)
- [ ] Each email domain assigned to a connection verified as owned by that
      customer before it is saved
- [ ] A real login through the customer's provider tested, and a login with
      an address outside the domains refused
- [ ] Customer told that disabling a person at their provider stops new
      logins, while an open ClaimAI session lasts until `SESSION_TTL_HOURS`

## Billing (if applicable)
- [ ] `STRIPE_SECRET_KEY` / `STRIPE_WEBHOOK_SECRET` configured (live mode)
- [ ] Webhook endpoint registered in the Stripe dashboard and verified
      receiving events

## Privacy & legal
- [ ] Provider identity set (`LEGAL_COMPANY_NAME`, `LEGAL_COMPANY_ADDRESS`,
      `LEGAL_CONTACT_EMAIL`, plus register entry/UID and VAT number where
      applicable) and checked on `/impressum`, `/privacy` and `/terms`
- [ ] Privacy Policy, Terms, DPA, Subprocessor list reviewed by legal
      counsel and published (see `docs/privacy/`)
- [ ] Data retention periods configured per tenant contract
      (`Tenant.claimRetentionDays` etc.)
- [ ] Data residency (`Tenant.dataRegion`) matches contractual commitments

## Monitoring
- [ ] CloudWatch log groups receiving web, worker and ClamAV logs
- [ ] CloudWatch alarms deployed and the SNS topic subscription **confirmed**
      (an unconfirmed email subscription silently drops every alarm) —
      `infrastructure/terraform-aws/cloudwatch.tf`
- [ ] `/api/ready` wired into external uptime monitoring (the load balancer
      only checks `/api/health`, which touches no dependency)
- [ ] A test alarm has actually been fired and received
- [ ] Alerting reviewed for: high 5xx rate, worker not running, queue
      backlog, failed login spikes, email/AI failure spikes

## CI/CD
- [ ] CI pipeline green on the deployed commit (lint, typecheck, tests, build)
- [ ] Gitleaks / dependency audit reviewed with no unresolved high-severity
      findings
- [ ] The GitHub deploy role is assumable only by this repository on its
      deploy ref, and no long-lived AWS access key exists in the repository's
      secrets (`infrastructure/terraform-aws/iam.tf`)
- [ ] A rollback has been rehearsed at least once
      (`docs/DEPLOYMENT.md` → Rolling back)

## Privacy (technical)
- [ ] Retention periods set per tenant (`claimRetentionDays`,
      `documentRetentionDays`, `auditLogRetentionDays`) and the daily
      retention job running (worker log "Retention cleanup completed")
- [ ] Backup retention documented next to the 30-day final-deletion grace
      period (`docs/privacy/DATENSCHUTZ.md` §5)

## Sign-off

Once every item above is checked and the responsible team has reviewed
this document, set `PRODUCTION_DATA_ALLOWED=true`. Record who approved
this and when (e.g., in your change management system) — this flag is the
last gate before the application will accept real customer data.
