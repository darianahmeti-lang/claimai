import { prisma } from "@/lib/prisma";
import { logger } from "@/lib/logger";
import type { Prisma } from "@prisma/client";

/**
 * Append-only audit log (spec §21, §151). Never exposed for update/delete
 * through the application API — only INSERT and read-only queries exist
 * here. Redact any field that could carry sensitive claim content before
 * it lands in `metadata`.
 */
export const AUDIT_ACTIONS = [
  "USER_REGISTERED",
  "USER_LOGIN",
  "USER_LOGOUT",
  "FAILED_LOGIN",
  "PASSWORD_RESET_REQUESTED",
  "PASSWORD_RESET_COMPLETED",
  "PASSWORD_CHANGED",
  "MFA_ENABLED",
  "MFA_DISABLED",
  "EMAIL_VERIFIED",
  "CLAIM_CREATED",
  "CLAIM_UPDATED",
  "CLAIM_VIEWED",
  "CLAIM_STATUS_CHANGED",
  "CLAIM_ASSIGNED",
  "CLAIM_REOPENED",
  "CLAIM_RESERVE_SET",
  "CLAIM_AMOUNT_APPROVED",
  "CLAIM_SETTLED",
  "CLAIM_MARKED_PAID",
  "DOCUMENT_UPLOADED",
  "DOCUMENT_DELETED",
  "DOCUMENT_DOWNLOADED",
  "DOCUMENT_REJECTED",
  "AI_ANALYSIS_STARTED",
  "AI_ANALYSIS_COMPLETED",
  "AI_ANALYSIS_FAILED",
  "AI_DECISION_APPROVED",
  "AI_DECISION_OVERRIDDEN",
  "AI_FINDING_REVIEWED",
  "EMAIL_SENT",
  "EMAIL_FAILED",
  "USER_CREATED",
  "USER_DELETED",
  "USER_INVITED",
  "USER_INVITATION_ACCEPTED",
  "ROLE_CHANGED",
  "DATA_EXPORTED",
  "DATA_DELETED",
  "PRIVACY_REQUEST_CREATED",
  "PRIVACY_REQUEST_COMPLETED",
  "API_KEY_CREATED",
  "API_KEY_REVOKED",
  "WEBHOOK_CREATED",
  "WEBHOOK_DELETED",
  "TENANT_SETTINGS_CHANGED",
  "SECURITY_INCIDENT_CREATED",
  "SECURITY_INCIDENT_UPDATED",
  "RULE_CREATED",
  "RULE_UPDATED",
  "IMPERSONATION_STARTED",
  "IMPERSONATION_ENDED",
  // A request refused for lack of permission, or because its target belongs
  // to another tenant. Always recorded with result FAILURE; the attempted
  // action is in `metadata.attemptedAction`.
  "ACCESS_DENIED",
  "CLAIMANT_REQUEST_SENT",
  "CLAIMANT_REPLY_RECEIVED",
  "USER_DEACTIVATED",
  "USER_REACTIVATED",
] as const;

export type AuditAction = (typeof AUDIT_ACTIONS)[number];

export interface AuditEntryInput {
  tenantId?: string | null;
  actorUserId?: string | null;
  action: AuditAction;
  targetType?: string;
  targetId?: string;
  ip?: string | null;
  result?: "SUCCESS" | "FAILURE";
  metadata?: Record<string, unknown>;
}

export async function recordAuditLog(entry: AuditEntryInput): Promise<void> {
  try {
    await prisma.auditLog.create({
      data: {
        tenantId: entry.tenantId ?? undefined,
        actorUserId: entry.actorUserId ?? undefined,
        action: entry.action,
        targetType: entry.targetType,
        targetId: entry.targetId,
        ip: entry.ip ?? undefined,
        result: entry.result ?? "SUCCESS",
        metadata: entry.metadata as never,
      },
    });
  } catch (err) {
    // Audit logging must never crash the primary operation, but a failure
    // here is itself operationally significant.
    logger.error("Failed to write audit log", { action: entry.action, error: String(err) });
  }
}

export async function listAuditLogs(params: {
  tenantId: string;
  claimId?: string;
  page?: number;
  pageSize?: number;
}) {
  const page = params.page ?? 1;
  const pageSize = Math.min(params.pageSize ?? 25, 100);

  // A claim's full audit trail includes events whose direct target is the
  // claim itself (status changes, creation, ...) AND events on objects
  // that belong to it — document uploads/rejections, AI analysis runs and
  // decisions — which are logged with `targetType: "Document" | "AIRun"`
  // but always carry the owning claim's id in `metadata.claimId`. Filtering
  // only on `targetType: "Claim"` (as this used to) silently drops all of
  // the latter, which is most of what a reviewer actually wants to see.
  const where: Prisma.AuditLogWhereInput = {
    tenantId: params.tenantId,
    ...(params.claimId
      ? {
          OR: [
            { targetType: "Claim", targetId: params.claimId },
            { metadata: { path: ["claimId"], equals: params.claimId } },
          ],
        }
      : {}),
  };

  const [items, total] = await Promise.all([
    prisma.auditLog.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: { actor: { select: { id: true, email: true, firstName: true, lastName: true } } },
    }),
    prisma.auditLog.count({ where }),
  ]);

  return { items, total, page, pageSize };
}
