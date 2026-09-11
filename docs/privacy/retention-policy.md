# Data Retention Policy — Template

> **Template – legal/regulatory review required** for your jurisdiction and
> insurance-industry record-keeping obligations, which often mandate
> minimum (not just maximum) retention periods.

## Configurable retention periods

Each tenant can configure the following (`Tenant.claimRetentionDays`,
`documentRetentionDays`, `auditLogRetentionDays`, `aiOutputRetentionDays`).
Defaults applied when unset (`src/jobs/handlers/retention-cleanup.ts`):

| Data category | Default | Notes |
|---|---|---|
| Claims (closed/archived) | 10 years | Insurance records are often subject to long statutory retention — verify per jurisdiction/line of business before shortening |
| Documents | 10 years | Tied to claim retention; deleted independently if older than its own window |
| Audit logs | 10 years | Balances accountability needs against storage/privacy minimization |
| AI outputs | Governed by claim retention (AI runs are deleted with their claim) | Configurable via `aiOutputRetentionDays` for a shorter, independent window if desired |

## Mechanics

1. **Soft delete first**: closed/archived claims past their retention
   window get `deletedAt` set — they disappear from all normal queries
   immediately but are not yet physically removed.
2. **Hard delete after a grace period**: 30 days after soft-delete,
   documents are permanently removed from object storage and the database
   (`HARD_DELETE_GRACE_DAYS` in `retention-cleanup.ts`). This grace period
   exists to allow recovery from an erroneous deletion trigger.
3. **Backups**: hard deletion removes the live copy; backup retention is
   governed separately by `../BACKUP_AND_DR.md` and your backup provider's
   retention settings — a deleted record may persist in backups until
   those age out. Document this fact to customers/data subjects
   requesting deletion.
4. **Audit logs are append-only** and are only removed by the retention
   job reaching their configured age — never editable or deletable through
   the application API otherwise.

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
