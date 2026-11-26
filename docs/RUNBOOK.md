# Operations Runbook

## Health checks

- `GET /api/health` — liveness (process is up).
- `GET /api/ready` — readiness (DB + Redis reachable). Wire this into your
  load balancer / orchestrator's readiness probe, not liveness.

## Common incidents

### Database outage
1. Check `/api/ready` — `checks.database` will be `false`.
2. Web requests will 5xx on any DB-backed route; the app does not have a
   read-only degraded mode.
3. Failover to your managed Postgres's standby (if configured) or restore
   from backup (see `docs/BACKUP_AND_DR.md`).
4. Background jobs will retry with exponential backoff (BullMQ default
   5 attempts) — once the DB is back, queued jobs drain automatically.

### Redis outage
1. Rate limiting **fails open** (`src/security/rate-limit.ts`) — requests
   are allowed through rather than the whole app going down, but this
   means rate limits are not enforced while Redis is down. Treat this as
   an alertable, time-boxed condition, not a steady state.
2. Background jobs cannot be enqueued — claim creation still succeeds
   (email/AI are queued *after* the claim is saved and the calls are
   wrapped to swallow enqueue failures), but downstream processing
   (scan/extract/analyze/email) will not happen until Redis recovers.
   Once Redis is back, manually re-trigger analysis via the "AI-Analyse
   erneut starten" button and use the "E-Mail erneut senden" action for
   any claims whose notification didn't go out.

### Email provider outage
- Claims are never lost — `EmailEvent.status` moves to `FAILED`, the
  claim's `emailStatus` reflects it, and staff see a "Benachrichtigung
  konnte nicht versendet werden" notice with a retry button.
- BullMQ retries the `email.send` job automatically; check `.local-outbox/`
  (dev) or your provider's dashboard for delivery logs.

### AI provider outage / errors
- `AIRun.status` becomes `FAILED`, `Claim.aiStatus` becomes `FAILED`, and
  the claim is moved to `MANUAL_REVIEW` automatically — staff can proceed
  without the AI result. Nothing blocks on AI availability.

### Storage (S3/MinIO) outage
- New uploads fail with an error surfaced to the user; already-uploaded
  documents' malware scan/extraction jobs will retry and fail until
  storage recovers, but the claim itself is unaffected.

### Suspicious login activity / brute force
- Failed logins are audit-logged (`FAILED_LOGIN`) with the source IP.
- Accounts auto-lock after 5 failed attempts for 15 minutes
  (`src/services/auth-service.ts`).
- For a confirmed compromise: revoke all sessions
  (`revokeAllSessionsForUser`), force a password reset, and record a
  `SecurityIncident` via the Super Admin panel (`/admin/incidents`).

### Lost authenticator (MFA)

1. The person signs in with one of the recovery codes they were shown when
   they set MFA up. Each code works once, on the same screen as the
   authenticator code.
2. Without recovery codes there is no self-service reset, and no reset in
   the UI. Verify the person's identity out of band, the way your support
   process requires, then clear their second factor directly in the database:
   `UPDATE "User" SET "mfaEnabled" = false, "mfaSecretEncrypted" = NULL,
   "mfaRecoveryCodesHashed" = '{}' WHERE email = '…';`
   and revoke their sessions (`UPDATE "Session" SET "revokedAt" = now() WHERE
   "userId" = …`).
3. If MFA is required for the account, the next login sends them straight to
   `/mfa/einrichten` to enrol a new authenticator.
4. Record who approved the reset, and why, in your change log.

## Key rotation

- **SESSION_SECRET / CSRF_SECRET**: rotating invalidates all active
  sessions and in-flight CSRF tokens — schedule during low traffic, or
  accept the forced re-login.
- **API keys**: revoke via `/app/settings/api-keys`, issue a new one — the
  raw value is shown exactly once.
- **Webhook secrets**: delete and recreate the webhook (`/app/settings/webhooks`)
  to rotate its signing secret.
- **AI/Email/Storage provider credentials**: update the relevant env var(s)
  and restart the app + worker; no data migration needed.

## Tenant suspension

Set `Tenant.status = SUSPENDED` (via a Super Admin action / direct DB
update until a dedicated UI exists) — `requireTenantContext()` immediately
rejects all requests for a suspended tenant with 403.

## Scaling

- Web: stateless, scale horizontally behind the load balancer.
- Worker: scale horizontally; BullMQ handles concurrent workers safely
  (each job is claimed by exactly one worker).
- Watch queue depth (`retention.cleanup`, `claim.analyze`, `email.send`)
  as a leading indicator of worker under-provisioning.

## Retention job

Runs daily at 03:00 UTC (`scripts/worker.ts` schedules it via BullMQ's job
scheduler). To run it manually: enqueue a job on the `retention.cleanup`
queue, or call `runRetentionCleanup()` directly from a one-off script.
