# Incident Response Policy (Template)

**Status: template — requires legal/compliance review and adaptation to
your organization and applicable law before use.** This document describes
the technical mechanics ClaimAI provides; it does not by itself satisfy any
regulatory notification obligation.

## Severity levels

| Severity | Definition | Example |
|---|---|---|
| CRITICAL | Confirmed unauthorized access to personal/claims data across tenants, or system-wide outage | Cross-tenant data leak, ransomware |
| HIGH | Confirmed unauthorized access within a single tenant, or a vulnerability with a known active exploit | Compromised staff account used to export data |
| MEDIUM | Vulnerability discovered with no evidence of exploitation | Dependency CVE affecting an unused code path |
| LOW | Minor policy violation, no data exposure | Misconfigured non-sensitive setting |

## Process

1. **Detect** — via monitoring/alerting, a report (see `SECURITY.md` for
   the reporting channel), or routine review.
2. **Triage & record** — create a `SecurityIncident` record (Super Admin
   panel, `/admin/incidents`, or directly via `POST /api/v1/admin/security-incidents`)
   with severity, description, affected tenant(s), and affected data types.
   Assign an owner.
3. **Contain** — depending on the incident: revoke sessions
   (`revokeAllSessionsForUser`), revoke/rotate API keys or webhook secrets,
   suspend the affected tenant (`Tenant.status = SUSPENDED`), rotate
   `SESSION_SECRET`/`CSRF_SECRET` if session forgery is suspected, block
   the source IP/pattern at the WAF.
4. **Investigate** — use the audit log (`AuditLog` table / claim-level
   Audit-Log tab) to reconstruct the timeline: who did what, when, from
   which IP. Check `EmailEvent`, `AIRun`, and `WebhookDelivery` records for
   related activity.
5. **Eradicate & recover** — patch the vulnerability, restore from backup
   if data integrity is affected (`docs/BACKUP_AND_DR.md`), verify tenant
   isolation and access controls are intact before resuming normal
   operation.
6. **Notify** — determine whether the incident meets a legal notification
   threshold (e.g., under the Swiss FADP/DSG or GDPR, depending on
   applicable law and where data subjects are located) **with legal
   counsel** — this is not something the software determines
   automatically. Update `SecurityIncident.notifiedAt` once done.
7. **Close & review** — set status to `RESOLVED`, record the resolution
   and root cause, and hold a blameless post-mortem for HIGH/CRITICAL
   incidents. Update this runbook / the threat model if a gap is found.

## Data breach specifics

For an incident involving personal data (claims, customer PII, documents):
- Identify affected data subjects and data categories as precisely as
  possible using the claim/document records tied to the incident.
- Preserve evidence (audit log entries, relevant `AIRun`/`EmailEvent`
  records) before any remediation that could overwrite it.
- Coordinate with the tenant(s) affected — they are typically the data
  controller; ClaimAI (the platform operator) is typically a processor,
  which affects who has the legal notification obligation. Confirm this
  allocation in your DPA (`docs/privacy/data-processing-agreement.md`).

## Contacts

Fill in for your deployment: on-call rotation, legal counsel, DPO (if
appointed), affected-tenant notification template, regulator contact
details (if applicable under your jurisdiction).
