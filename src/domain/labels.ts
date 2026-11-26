import type { ClaimPriority, MembershipStatus, Role } from "@prisma/client";

/**
 * German names for the codes the database stores, as staff see them on
 * screen. One place, so the same role or status reads the same everywhere
 * (navigation, lists, detail pages, settings) and no enum value such as
 * `CLAIMS_AGENT` or `NOT_STARTED` reaches the screen.
 * Claim statuses live in ./claim-status-label (shared with API messages).
 */
export const ROLE_LABEL: Record<Role, string> = {
  TENANT_ADMIN: "Admin",
  MANAGER: "Manager:in",
  CLAIMS_AGENT: "Sachbearbeitung",
  AUDITOR: "Revision (nur lesen)",
  VIEWER: "Nur lesen",
  CUSTOMER: "Kundenzugang",
};

export const PRIORITY_LABEL: Record<ClaimPriority, string> = {
  LOW: "Niedrig",
  MEDIUM: "Normal",
  HIGH: "Hoch",
  URGENT: "Dringend",
};

export const MEMBERSHIP_STATUS_LABEL: Record<MembershipStatus, string> = {
  ACTIVE: "Aktiv",
  INVITED: "Eingeladen",
  DISABLED: "Deaktiviert",
};

/** Claim.aiStatus (free string in the schema). */
export const AI_STATUS_LABEL: Record<string, string> = {
  NOT_STARTED: "Nicht gestartet",
  QUEUED: "In Warteschlange",
  PROCESSING: "Läuft",
  COMPLETED: "Abgeschlossen",
  FAILED: "Fehlgeschlagen",
};

/** Claim.emailStatus: the insurer's notification about a new claim. */
export const EMAIL_STATUS_LABEL: Record<string, string> = {
  PENDING: "Ausstehend",
  SENT: "Versendet",
  FAILED: "Fehlgeschlagen",
};

/** Looks a code up in a label table; unknown codes are shown as they are rather than hidden. */
export function labelFor(table: Record<string, string>, code: string | null | undefined): string {
  if (!code) return "—";
  return table[code] ?? code;
}
