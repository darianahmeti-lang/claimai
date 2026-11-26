import type { ClaimStatus } from "@prisma/client";

/**
 * German names of the claim statuses, as staff see them. Kept in the domain
 * rather than next to the badge component so API error messages name a
 * status the same way the screen does ("nach «Genehmigt»"), instead of
 * surfacing the enum value.
 */
export const CLAIM_STATUS_LABEL: Record<ClaimStatus, string> = {
  DRAFT: "Entwurf",
  SUBMITTED: "Eingereicht",
  RECEIVED: "Eingegangen",
  PROCESSING: "In Bearbeitung",
  AI_REVIEW: "AI-Prüfung",
  NEEDS_INFORMATION: "Info benötigt",
  MANUAL_REVIEW: "Manuelle Prüfung",
  APPROVED: "Genehmigt",
  SETTLEMENT: "In Regulierung",
  PAID: "Bezahlt",
  REJECTED: "Abgelehnt",
  CLOSED: "Abgeschlossen",
  ARCHIVED: "Archiviert",
};
