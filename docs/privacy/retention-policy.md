# Data Retention Policy — Template

> **Template – legal/regulatory review required** for your jurisdiction and
> insurance-industry record-keeping obligations, which often mandate
> minimum (not just maximum) retention periods.

## Configurable retention periods

Each tenant can configure `Tenant.claimRetentionDays`,
`documentRetentionDays` and `auditLogRetentionDays`. None of them can be set
below 365 days, and the retention job never applies a shorter period, also
for values stored earlier (`src/domain/retention.ts`). Defaults applied when
unset (`src/jobs/handlers/retention-cleanup.ts`):

| Data category | Default | Notes |
|---|---|---|
| Claims (closed/archived) | 10 years | Insurance records are often subject to long statutory retention — verify per jurisdiction/line of business before shortening |
| Documents | 10 years | Tied to claim retention; deleted independently if older than its own window |
| Audit logs | 10 years | Balances accountability needs against storage/privacy minimization |
| AI outputs | Governed by claim retention (AI runs are deleted with their claim) | The setting `aiOutputRetentionDays` exists but is **not applied** by the retention job; a separate, shorter window for AI outputs is not implemented |
| Audit entries without a tenant (failed logins with IP, account anonymisation) | 365 days | Fixed (`PLATFORM_AUDIT_RETENTION_DAYS`) |

## Mechanics

See `DATENSCHUTZ.md` §5 for the full deletion concept (German). In short:

1. **Soft delete first**: deleted or expired records disappear from every
   view at once (claims together with their documents).
2. **Final removal after a 30-day grace period** (`HARD_DELETE_GRACE_DAYS`
   in `src/jobs/handlers/retention-cleanup.ts`): claims are removed with
   their files, documents, messages, AI runs, status history, rule results,
   claimant questions, notifications and e-mail records; customers without
   remaining claims are removed, others are anonymised; deleted user
   accounts are anonymised. Finished e-mail records expire after 90 days.
3. **Backups**: final removal affects the live system; backup retention is
   governed separately by `../BACKUP_AND_DR.md` and your backup provider —
   a deleted record may persist in backups until those age out. Document
   this to data subjects requesting deletion.
4. **Audit logs are append-only** and are only removed by the retention
   job reaching their configured age. E-mail addresses in audit entries are
   masked.

## Legal holds

Not yet implemented as a dedicated feature. If a legal hold is required
(litigation, regulatory investigation), retention automation must be
paused manually for the affected records until this is built — track this
as a gap if your compliance requirements need it before go-live.

## Right-to-delete interaction

See `../../src/services/privacy-service.ts`: a claim that is not yet
`CLOSED`/`ARCHIVED`/`REJECTED` cannot be deleted on request — the deletion
request is recorded with status `BLOCKED` and a reason, rather than
silently failing or force-deleting an active insurance case.
