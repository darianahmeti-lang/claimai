import { Badge } from "@/components/ui/badge";
import type { ClaimStatus, ClaimPriority } from "@prisma/client";

const STATUS_VARIANT: Record<ClaimStatus, "default" | "success" | "warning" | "destructive" | "info" | "outline"> = {
  DRAFT: "outline",
  SUBMITTED: "info",
  RECEIVED: "info",
  PROCESSING: "info",
  AI_REVIEW: "warning",
  NEEDS_INFORMATION: "warning",
  MANUAL_REVIEW: "warning",
  APPROVED: "success",
  SETTLEMENT: "info",
  PAID: "success",
  REJECTED: "destructive",
  CLOSED: "default",
  ARCHIVED: "outline",
};

const STATUS_LABEL: Record<ClaimStatus, string> = {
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

export function ClaimStatusBadge({ status }: { status: ClaimStatus }) {
  return <Badge variant={STATUS_VARIANT[status]}>{STATUS_LABEL[status]}</Badge>;
}

const PRIORITY_VARIANT: Record<ClaimPriority, "default" | "success" | "warning" | "destructive"> = {
  LOW: "default",
  MEDIUM: "default",
  HIGH: "warning",
  URGENT: "destructive",
};

export function PriorityBadge({ priority }: { priority: ClaimPriority }) {
  return <Badge variant={PRIORITY_VARIANT[priority]}>{priority}</Badge>;
}

export { STATUS_LABEL };
