/**
 * Lower bounds for the retention periods a tenant can configure.
 *
 * A tenant admin sets how long claims, documents and audit entries are kept
 * (PATCH /api/v1/tenant/settings). Without a floor, one compromised or
 * careless admin account could set a day and have the retention job destroy
 * every closed claim and empty the audit trail (including the entry recording
 * that change). The floor is a technical safeguard, not a legal statement:
 * the periods each insurer must keep are decided outside the software
 * (docs/privacy/DATENSCHUTZ.md).
 */
export const MIN_RETENTION_DAYS = 365;

/** Tenant value or default, never below the floor (also for values stored before the floor existed). */
export function effectiveRetentionDays(configured: number | null | undefined, fallback: number): number {
  return Math.max(MIN_RETENTION_DAYS, configured ?? fallback);
}
