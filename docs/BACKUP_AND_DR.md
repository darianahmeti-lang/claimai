# Backup & Disaster Recovery

## Targets (MVP defaults — adjust per contract/SLA)

| Metric | Target |
|---|---|
| RPO (Recovery Point Objective) | ≤ 24 hours |
| RTO (Recovery Time Objective) | ≤ 8 hours |

These are placeholder MVP targets, not a contractual commitment. Production
deployments serving paying customers should tighten these (most managed
Postgres providers support point-in-time recovery down to seconds of RPO)
and document the agreed values per customer contract / SLA.

## What is backed up

1. **PostgreSQL** — the system of record for everything except file bytes
   (claims, users, audit logs, AI runs, etc.). Use your managed Postgres
   provider's automated daily snapshots + point-in-time recovery (WAL
   archiving), retained per `docs/privacy/retention-policy.md`.
2. **Object storage (documents, exports)** — enable bucket versioning at
   minimum; cross-region replication for higher durability if required by
   contract.
3. **Redis** — treated as ephemeral/rebuildable (queue state and rate-limit
   counters). Not backed up; a Redis loss means in-flight background jobs
   need to be re-triggered manually (see `docs/RUNBOOK.md`), not a data-loss
   event for claim data itself.

## Backup encryption

Backups must be encrypted at rest — use your cloud provider's default
encryption for automated snapshots, and enable default bucket encryption
(SSE-S3 or SSE-KMS) for object storage.

## Restore procedure (test this regularly, not just when you need it)

1. **Database**: restore the snapshot/PITR target into a **new** instance
   (never restore over the live production instance). Point a staging copy
   of the app at it, run `npx prisma migrate deploy` if the restored
   snapshot predates the current schema, and verify:
   - `GET /api/ready` returns `ready: true`.
   - A known claim record loads correctly in the UI.
   - Tenant isolation still holds (spot-check two tenants).
2. **Object storage**: restore the affected object version(s) or the whole
   bucket from replication. Verify document downloads work for a sample of
   restored claims (checksum against `Document.checksumSha256` in the DB).
3. Only after both are verified, cut production traffic over (DNS/load
   balancer) to the restored database.
4. Document the actual RPO/RTO achieved in the incident record (see
   `docs/INCIDENT_RESPONSE.md`) and compare against target.

## Recommended cadence

- Automated DB snapshots: daily, PITR enabled continuously.
- Restore drill: quarterly, into an isolated environment, with results
  logged (date, RPO/RTO achieved, issues found).
- Object storage restore drill: at least annually, or after any storage
  provider migration.
