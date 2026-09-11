import { prisma } from "@/lib/prisma";
import { nextClaimNumber } from "@/domain/claim-number";
import { assertValidTransition } from "@/domain/claim-workflow";
import { recordAuditLog } from "@/services/audit-service";
import { ForbiddenError } from "@/server/tenant-context";
import type { Claim, ClaimStatus, Prisma } from "@prisma/client";
import { documentScanQueue, claimAnalyzeQueue } from "@/jobs/queue";
import { enqueueClaimNotificationEmail } from "@/services/email-service";
import { notifyClaimStaff } from "@/services/notification-service";
import { evaluateRule, ruleDefinitionSchema, type RuleAction } from "@/domain/rule-engine";
import { assertProductionDataAllowed } from "@/security/production-gate";

import type { CreateClaimInput } from "@/domain/claim-input";
export { createClaimSchema } from "@/domain/claim-input";
export type { CreateClaimInput } from "@/domain/claim-input";

export interface CreateClaimResult {
  claim: Claim;
  isDuplicate: boolean;
}

/**
 * Creates a claim end-to-end (spec §7-8, §148, §186-188):
 *  - runs entirely in a DB transaction (claim + customer + audit + status
 *    history all succeed or none do)
 *  - is idempotent on `idempotencyKey` so a retried submit never creates a
 *    duplicate claim
 *  - never depends on email/AI availability — those are queued afterwards
 */
export async function createClaim(
  tenantId: string,
  input: CreateClaimInput,
  actor: { userId?: string | null; source: "PORTAL" | "AGENT" | "API" },
): Promise<CreateClaimResult> {
  assertProductionDataAllowed();

  if (input.idempotencyKey) {
    // Scoped to the tenant: the key comes from the caller, so an unscoped
    // lookup would let one insurer's retry resolve to another insurer's
    // claim — disclosing it and silently dropping the new one.
    const existing = await prisma.claim.findUnique({
      where: { tenantId_idempotencyKey: { tenantId, idempotencyKey: input.idempotencyKey } },
    });
    if (existing) return { claim: existing, isDuplicate: true };
  }

  const claim = await prisma.$transaction(async (tx) => {
    let customer = await tx.customer.findFirst({
      where: { tenantId, email: input.email, deletedAt: null },
    });
    if (!customer) {
      customer = await tx.customer.create({
        data: {
          tenantId,
          firstName: input.firstName,
          lastName: input.lastName,
          email: input.email,
          phone: input.phone,
          addressLine: input.addressLine,
          city: input.city,
          postalCode: input.postalCode,
          country: input.country,
        },
      });
    }

    let policyId: string | undefined;
    if (input.policyNumber) {
      const policy = await tx.policy.upsert({
        where: { tenantId_policyNumber: { tenantId, policyNumber: input.policyNumber } },
        create: { tenantId, customerId: customer.id, policyNumber: input.policyNumber },
        update: {},
      });
      policyId = policy.id;
    }

    const claimNumber = await nextClaimNumber(tx);

    const created = await tx.claim.create({
      data: {
        tenantId,
        claimNumber,
        customerId: customer.id,
        policyId,
        policyNumber: input.policyNumber,
        claimType: input.claimType,
        incidentDate: new Date(input.incidentDate),
        incidentTime: input.incidentTime,
        location: input.location,
        description: input.description,
        amountCents: input.amountCents ?? null,
        currency: input.currency ?? "CHF",
        source: actor.source,
        status: "SUBMITTED",
        privacyNoticeVersion: input.privacyNoticeVersion ?? "v1",
        idempotencyKey: input.idempotencyKey,
      },
    });

    await tx.claimStatusHistory.create({
      data: { claimId: created.id, toStatus: "SUBMITTED", changedById: actor.userId ?? undefined },
    });

    return created;
  });

  await recordAuditLog({
    tenantId,
    actorUserId: actor.userId,
    action: "CLAIM_CREATED",
    targetType: "Claim",
    targetId: claim.id,
    metadata: { claimNumber: claim.claimNumber, source: actor.source },
  });

  // Fire-and-forget follow-up work: never let email/AI availability affect
  // claim creation success (spec §186-188). AI analysis is intentionally
  // NOT queued here — see maybeTriggerClaimAnalysis: for a claim submitted
  // with documents attached in the same request, analysis must wait until
  // those documents have finished the async scan+extract pipeline, or the
  // AI would run against zero documents. The caller triggers analysis once
  // it knows whether documents are still to be uploaded (see the public
  // and agent claim-creation routes).
  const received = await transitionClaimStatus(tenantId, claim.id, "RECEIVED", { actorUserId: actor.userId ?? null });
  await enqueueClaimNotificationEmail(tenantId, claim.id).catch(() => undefined);
  await notifyClaimStaff(tenantId, claim.id, {
    type: "CLAIM_CREATED",
    title: `Neue Schadenmeldung ${claim.claimNumber}`,
    body: `${claim.claimType} · ${claim.description.slice(0, 120)}`,
  }).catch(() => undefined);

  return { claim: received, isDuplicate: false };
}

export async function scheduleDocumentScan(tenantId: string, documentId: string) {
  await documentScanQueue.add("scan", { documentId, tenantId });
}

/**
 * Enqueues AI analysis exactly once, and only once every document attached
 * to the claim has reached a terminal scan/processing state (spec §11,
 * §65, §187-188). Safe to call multiple times / concurrently: the
 * NOT_STARTED -> QUEUED transition is atomic, so only the caller that
 * observes "no documents still processing" AND wins that transition
 * actually enqueues the job.
 */
export async function maybeTriggerClaimAnalysis(tenantId: string, claimId: string): Promise<void> {
  const documents = await prisma.document.findMany({ where: { claimId, tenantId, deletedAt: null } });

  const stillProcessing = documents.some(
    (d) =>
      d.scanStatus === "UPLOADED" ||
      d.scanStatus === "SCANNING" ||
      (d.scanStatus === "CLEAN" && (d.processingStatus === "PENDING" || d.processingStatus === "PROCESSING")),
  );
  if (stillProcessing) return;

  const claimed = await prisma.claim.updateMany({
    where: { id: claimId, tenantId, aiStatus: "NOT_STARTED" },
    data: { aiStatus: "QUEUED" },
  });
  if (claimed.count === 0) return;

  await claimAnalyzeQueue.add("analyze", { claimId, tenantId });
}

export async function transitionClaimStatus(
  tenantId: string,
  claimId: string,
  toStatus: ClaimStatus,
  opts: { reason?: string | null; actorUserId?: string | null },
): Promise<Claim> {
  return prisma.$transaction(async (tx) => {
    const claim = await tx.claim.findFirst({ where: { id: claimId, tenantId } });
    if (!claim) throw new ForbiddenError("Claim not found in this tenant.");

    assertValidTransition(claim.status, toStatus, opts.reason);

    const updated = await tx.claim.update({
      where: { id: claim.id },
      data: {
        status: toStatus,
        closedAt: toStatus === "CLOSED" ? new Date() : claim.closedAt,
      },
    });

    await tx.claimStatusHistory.create({
      data: {
        claimId: claim.id,
        fromStatus: claim.status,
        toStatus,
        reason: opts.reason ?? undefined,
        changedById: opts.actorUserId ?? undefined,
      },
    });

    return updated;
  }).then(async (updated) => {
    await recordAuditLog({
      tenantId,
      actorUserId: opts.actorUserId,
      action: "CLAIM_STATUS_CHANGED",
      targetType: "Claim",
      targetId: claimId,
      metadata: { toStatus, reason: opts.reason },
    });
    return updated;
  });
}

export interface ListClaimsFilters {
  status?: ClaimStatus;
  claimType?: string;
  priority?: string;
  assignedUserId?: string;
  search?: string;
  page?: number;
  pageSize?: number;
  /**
   * Restricts the result to claims belonging to this portal user, mirroring
   * the `assertClaimAccessible` check the single-claim route applies. Without
   * it a CUSTOMER would see the whole tenant's claim list even though they
   * cannot open any individual foreign claim.
   */
  restrictToCustomerUserId?: string;
}

export async function listClaims(tenantId: string, filters: ListClaimsFilters) {
  const page = Math.max(filters.page ?? 1, 1);
  const pageSize = Math.min(Math.max(filters.pageSize ?? 25, 1), 100);

  const where: Prisma.ClaimWhereInput = {
    tenantId,
    deletedAt: null,
    ...(filters.restrictToCustomerUserId ? { customer: { userId: filters.restrictToCustomerUserId } } : {}),
    ...(filters.status ? { status: filters.status } : {}),
    ...(filters.claimType ? { claimType: filters.claimType } : {}),
    ...(filters.priority ? { priority: filters.priority as never } : {}),
    ...(filters.assignedUserId ? { assignedUserId: filters.assignedUserId } : {}),
    ...(filters.search
      ? {
          OR: [
            { claimNumber: { contains: filters.search, mode: "insensitive" } },
            { policyNumber: { contains: filters.search, mode: "insensitive" } },
            { customer: { email: { contains: filters.search, mode: "insensitive" } } },
            { customer: { lastName: { contains: filters.search, mode: "insensitive" } } },
          ],
        }
      : {}),
  };

  const [items, total] = await Promise.all([
    prisma.claim.findMany({
      where,
      include: { customer: true, assignedAgent: { select: { id: true, firstName: true, lastName: true, email: true } } },
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.claim.count({ where }),
  ]);

  return { items, total, page, pageSize };
}

export async function getClaimForTenant(tenantId: string, claimId: string) {
  const claim = await prisma.claim.findFirst({
    where: { id: claimId, tenantId, deletedAt: null },
    include: {
      customer: true,
      policy: true,
      assignedAgent: { select: { id: true, firstName: true, lastName: true, email: true } },
      documents: { where: { deletedAt: null }, orderBy: { uploadedAt: "desc" } },
      statusHistory: { orderBy: { createdAt: "desc" }, include: { changedBy: { select: { id: true, firstName: true, lastName: true, email: true } } } },
      aiRuns: { orderBy: { startedAt: "desc" } },
      messages: { orderBy: { createdAt: "asc" }, include: { authorUser: { select: { id: true, firstName: true, lastName: true } } } },
      ruleResults: { include: { rule: true }, orderBy: { createdAt: "desc" } },
    },
  });
  if (!claim) throw new ForbiddenError("Claim not found in this tenant.");
  return claim;
}

export async function assignClaim(tenantId: string, claimId: string, assigneeUserId: string | null, actorUserId: string) {
  const claim = await prisma.claim.findFirst({ where: { id: claimId, tenantId } });
  if (!claim) throw new ForbiddenError("Claim not found in this tenant.");

  if (assigneeUserId) {
    const membership = await prisma.membership.findFirst({ where: { tenantId, userId: assigneeUserId, status: "ACTIVE" } });
    if (!membership) throw new ForbiddenError("Assignee is not an active member of this tenant.");
  }

  const updated = await prisma.claim.update({ where: { id: claim.id }, data: { assignedUserId: assigneeUserId } });
  await recordAuditLog({
    tenantId,
    actorUserId,
    action: "CLAIM_ASSIGNED",
    targetType: "Claim",
    targetId: claim.id,
    metadata: { assigneeUserId },
  });
  return updated;
}

/** Evaluates all enabled tenant rules for a claim and applies their actions (spec §46). */
export async function evaluateRulesForClaim(tenantId: string, claimId: string): Promise<RuleAction[]> {
  const [claim, rules, documents] = await Promise.all([
    prisma.claim.findFirstOrThrow({ where: { id: claimId, tenantId } }),
    prisma.rule.findMany({ where: { tenantId, enabled: true } }),
    prisma.document.findMany({ where: { claimId, deletedAt: null } }),
  ]);

  const appliedActions: RuleAction[] = [];

  for (const rule of rules) {
    const parsed = ruleDefinitionSchema.safeParse(rule.definition);
    if (!parsed.success) continue;

    const { matched, actions } = evaluateRule(parsed.data, {
      amountCents: claim.amountCents,
      claimType: claim.claimType,
      documentCount: documents.length,
      priority: claim.priority,
      documentTypes: [],
    });

    await prisma.claimRuleResult.create({
      data: { claimId, ruleId: rule.id, ruleVersion: rule.version, matched, actions: actions as never },
    });

    if (matched) appliedActions.push(...actions);
  }

  for (const action of appliedActions) {
    if (action.type === "SET_PRIORITY") {
      await prisma.claim.update({ where: { id: claimId }, data: { priority: action.value } });
    }
  }

  return appliedActions;
}
