import { Badge } from "@/components/ui/badge";
import type { ClaimStatus, ClaimPriority } from "@prisma/client";
import { CLAIM_STATUS_LABEL } from "@/domain/claim-status-label";
import { PRIORITY_LABEL } from "@/domain/labels";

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

// One source for the German status names, shared with API error messages.
const STATUS_LABEL = CLAIM_STATUS_LABEL;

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
  return <Badge variant={PRIORITY_VARIANT[priority]}>{PRIORITY_LABEL[priority]}</Badge>;
}

export { STATUS_LABEL };
