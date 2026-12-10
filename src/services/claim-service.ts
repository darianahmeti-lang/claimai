import { prisma } from "@/lib/prisma";
import { TERMINAL_CLAIM_STATUSES } from "@/domain/claim-status-label";
import { nextClaimNumber } from "@/domain/claim-number";
import {
  assertValidTransition,
  canRoleTransition,
  dedicatedActionFor,
  isDecisionTransition,
  ClaimTransitionForbiddenError,
  ClaimTransitionReasonRequiredError,
  ClaimTransitionRequiresActionError,
  InvalidClaimTransitionError,
} from "@/domain/claim-workflow";
import { recordAuditLog } from "@/services/audit-service";
import { ForbiddenError } from "@/server/tenant-context";
import type { Claim, ClaimStatus, Prisma, Role } from "@prisma/client";
import { documentScanQueue, claimAnalyzeQueue } from "@/jobs/queue";
import { enqueueClaimNotificationEmail } from "@/services/email-service";
import { notifyClaimStaff } from "@/services/notification-service";
import { emitClaimEvent } from "@/services/webhook-service";
import { evaluateRule, ruleDefinitionSchema, type RuleAction } from "@/domain/rule-engine";
import { assertProductionDataAllowed } from "@/security/production-gate";
import { checkPolicyCoverage } from "@/domain/policy-coverage";
import { assertReserveAllowed, assertApprovedAmountAllowed, assertPayable, netPayableCents } from "@/domain/settlement";

import { CLAIM_TYPES, type CreateClaimInput } from "@/domain/claim-input";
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
  await emitClaimEvent(tenantId, "claim.created", claim, { source: actor.source });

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
  opts: { reason?: string | null; actorUserId?: string | null; actorRole?: Role },
): Promise<Claim> {
  return prisma.$transaction(async (tx) => {
    const claim = await tx.claim.findFirst({ where: { id: claimId, tenantId } });
    if (!claim) throw new ForbiddenError("Claim not found in this tenant.");

    // Checked against the status read inside this transaction, not one read
    // earlier: a claim closed concurrently would otherwise turn a permitted
    // hand-off to MANUAL_REVIEW into a reopen by someone who may not reopen.
    if (opts.actorRole) {
      if (!canRoleTransition(opts.actorRole, claim.status, toStatus)) {
        throw new ClaimTransitionForbiddenError(claim.status, toStatus);
      }
    } else if (!opts.actorUserId && isDecisionTransition(claim.status, toStatus)) {
      // No person behind this change — the AI analysis job or another
      // automated path. Those may move a claim through handling, but never
      // approve, reject, settle, pay, close, archive or reopen it.
      throw new ClaimTransitionForbiddenError(claim.status, toStatus);
    }

    assertValidTransition(claim.status, toStatus, opts.reason);

    const updated = await tx.claim.update({
      where: { id: claim.id },
      data: {
        status: toStatus,
        // Cleared when a claim leaves CLOSED, not just set when it enters:
        // a reopened claim that kept its closedAt would still count as
        // settled in the processing-time KPI and in any closed-claims
        // report.
        closedAt: toStatus === "CLOSED" ? new Date() : claim.status === "CLOSED" ? null : claim.closedAt,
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

    return { updated, fromStatus: claim.status };
  }).then(async ({ updated, fromStatus }) => {
    await recordAuditLog({
      tenantId,
      actorUserId: opts.actorUserId,
      action: "CLAIM_STATUS_CHANGED",
      targetType: "Claim",
      targetId: claimId,
      metadata: { toStatus, reason: opts.reason },
    });
    // After the commit, so a receiver never hears of a change that was
    // rolled back. The reason stays out: it is free text and may name people.
    await emitClaimEvent(tenantId, "claim.status_changed", updated, { previousStatus: fromStatus });
    if (toStatus === "CLOSED") await emitClaimEvent(tenantId, "claim.closed", updated, { previousStatus: fromStatus });
    return updated;
  });
}

/**
 * A person changing a claim's status directly (the TRANSITION_STATUS action).
 *
 * The generic status change used to check only that the transition existed
 * in the state machine, so a claims agent could approve, reject, close or
 * mark a claim paid — and PAID could be reached without the approved amount
 * MARK_PAID insists on. Here the role is checked first (claim-workflow's
 * matrix), then transitions owned by a dedicated action are turned away, and
 * the role is checked once more inside the transaction that writes it.
 */
export async function changeClaimStatus(
  tenantId: string,
  claimId: string,
  toStatus: ClaimStatus,
  actor: { userId: string; role: Role },
  reason?: string | null,
): Promise<Claim> {
  const current = await prisma.claim.findFirst({
    where: { id: claimId, tenantId, deletedAt: null },
    select: { status: true },
  });
  if (!current) throw new ForbiddenError("Claim not found in this tenant.");

  // Authorisation before the redirect to a dedicated action, so a role that
  // may never make this decision is told exactly that.
  if (!canRoleTransition(actor.role, current.status, toStatus)) {
    throw new ClaimTransitionForbiddenError(current.status, toStatus);
  }
  const action = dedicatedActionFor(current.status, toStatus);
  if (action) throw new ClaimTransitionRequiresActionError(action, current.status, toStatus);

  return transitionClaimStatus(tenantId, claimId, toStatus, {
    reason,
    actorUserId: actor.userId,
    actorRole: actor.role,
  });
}

/** Roles allowed to pull a settled claim back into handling. */
export const REOPEN_ROLES = ["TENANT_ADMIN", "MANAGER"] as const;

/**
 * Reopens a closed claim (spec §8: controlled re-entry when new evidence,
 * a complaint or a recovery action turns up).
 *
 * A dedicated operation rather than a plain status change, because
 * reopening carries obligations a generic transition does not: only
 * management may do it, a justification is mandatory and kept on the
 * claim's history, it gets its own audit action so an auditor can find
 * reopenings without reading every status change, and the team is told.
 * Settlement figures are deliberately left untouched — they are the record
 * of what was decided at the time, and changing them requires a fresh
 * approval.
 */
export async function reopenClaim(
  tenantId: string,
  claimId: string,
  actor: { userId: string; role: Role },
  reason: string,
): Promise<Claim> {
  if (!REOPEN_ROLES.includes(actor.role as (typeof REOPEN_ROLES)[number])) {
    throw new ForbiddenError(
      "Reopening a closed claim requires a manager or tenant admin.",
      "Einen abgeschlossenen Fall dürfen nur Manager und Tenant-Admins wiedereröffnen.",
    );
  }
  if (!reason?.trim()) {
    throw new ClaimTransitionReasonRequiredError("MANUAL_REVIEW");
  }

  const existing = await prisma.claim.findFirst({ where: { id: claimId, tenantId, deletedAt: null } });
  if (!existing) throw new ForbiddenError("Claim not found in this tenant.");
  if (existing.status !== "CLOSED") {
    throw new InvalidClaimTransitionError(existing.status, "MANUAL_REVIEW");
  }

  // Runs the ordinary transition so history, closedAt handling and the
  // state machine stay the single source of truth.
  const claim = await transitionClaimStatus(tenantId, claimId, "MANUAL_REVIEW", {
    reason,
    actorUserId: actor.userId,
    actorRole: actor.role,
  });

  await recordAuditLog({
    tenantId,
    actorUserId: actor.userId,
    action: "CLAIM_REOPENED",
    targetType: "Claim",
    targetId: claim.id,
    metadata: { reason, previousStatus: "CLOSED" },
  });

  await notifyClaimStaff(tenantId, claim.id, {
    type: "CLAIM_REOPENED",
    title: `Fall wiedereröffnet: ${claim.claimNumber}`,
    body: reason.slice(0, 200),
  }).catch(() => undefined);

  return claim;
}

/** Reserve is day-to-day handling work. */
export const RESERVE_ROLES = ["TENANT_ADMIN", "MANAGER", "CLAIMS_AGENT"] as const;
/** Committing the insurer to a payout is a management decision. */
export const APPROVED_AMOUNT_ROLES = ["TENANT_ADMIN", "MANAGER"] as const;

function assertRole(role: Role, allowed: readonly Role[], what: string, publicMessage: string): void {
  if (!allowed.includes(role)) {
    throw new ForbiddenError(`${what} requires one of: ${allowed.join(", ")}`, publicMessage);
  }
}

async function loadClaimForSettlement(tenantId: string, claimId: string) {
  const claim = await prisma.claim.findFirst({ where: { id: claimId, tenantId, deletedAt: null } });
  if (!claim) throw new ForbiddenError("Claim not found in this tenant.");
  return claim;
}

/** Records the expected exposure while the claim is still being handled. */
export async function setClaimReserve(
  tenantId: string,
  claimId: string,
  actor: { userId: string; role: Role },
  reserveAmountCents: number,
): Promise<Claim> {
  assertRole(actor.role, RESERVE_ROLES, "Setting a reserve", "Ihre Rolle darf keine Reserve erfassen.");
  const claim = await loadClaimForSettlement(tenantId, claimId);
  assertReserveAllowed(claim.status, reserveAmountCents);

  const updated = await prisma.claim.update({ where: { id: claim.id }, data: { reserveAmountCents } });
  await recordAuditLog({
    tenantId,
    actorUserId: actor.userId,
    action: "CLAIM_RESERVE_SET",
    targetType: "Claim",
    targetId: claim.id,
    metadata: { reserveAmountCents, currency: claim.currency, previous: claim.reserveAmountCents },
  });
  await emitClaimEvent(tenantId, "claim.updated", updated, { changed: ["reserve"] });
  return updated;
}

/**
 * Records what the insurer agreed to pay, plus the excess borne by the
 * claimant. Both are kept on the claim in its own currency.
 */
export async function setClaimApprovedAmount(
  tenantId: string,
  claimId: string,
  actor: { userId: string; role: Role },
  amounts: { approvedAmountCents: number; deductibleCents?: number | null },
): Promise<Claim> {
  assertRole(
    actor.role,
    APPROVED_AMOUNT_ROLES,
    "Approving a settlement amount",
    "Die Genehmigung eines Auszahlungsbetrags ist Managern und Tenant-Admins vorbehalten.",
  );
  const claim = await loadClaimForSettlement(tenantId, claimId);
  assertApprovedAmountAllowed(claim.status, amounts.approvedAmountCents, amounts.deductibleCents);

  const updated = await prisma.claim.update({
    where: { id: claim.id },
    data: {
      approvedAmountCents: amounts.approvedAmountCents,
      deductibleCents: amounts.deductibleCents ?? claim.deductibleCents,
    },
  });
  await recordAuditLog({
    tenantId,
    actorUserId: actor.userId,
    action: "CLAIM_AMOUNT_APPROVED",
    targetType: "Claim",
    targetId: claim.id,
    metadata: {
      approvedAmountCents: amounts.approvedAmountCents,
      deductibleCents: updated.deductibleCents,
      netPayableCents: netPayableCents(updated.approvedAmountCents, updated.deductibleCents),
      currency: claim.currency,
    },
  });
  await emitClaimEvent(tenantId, "claim.updated", updated, { changed: ["approvedAmount"] });
  return updated;
}

/**
 * Marks the agreed payment as made. ClaimAI only records that this
 * happened — it performs no payment and talks to no bank.
 */
export async function markClaimPaid(
  tenantId: string,
  claimId: string,
  actor: { userId: string; role: Role },
): Promise<Claim> {
  assertRole(
    actor.role,
    APPROVED_AMOUNT_ROLES,
    "Marking a claim as paid",
    "Eine Zahlung als erfolgt markieren dürfen nur Manager und Tenant-Admins.",
  );
  const claim = await loadClaimForSettlement(tenantId, claimId);
  assertPayable(claim.status, claim.approvedAmountCents);

  const updated = await transitionClaimStatus(tenantId, claimId, "PAID", {
    reason: null,
    actorUserId: actor.userId,
    actorRole: actor.role,
  });
  await recordAuditLog({
    tenantId,
    actorUserId: actor.userId,
    action: "CLAIM_MARKED_PAID",
    targetType: "Claim",
    targetId: claim.id,
    metadata: {
      approvedAmountCents: claim.approvedAmountCents,
      deductibleCents: claim.deductibleCents,
      netPayableCents: netPayableCents(claim.approvedAmountCents, claim.deductibleCents),
      currency: claim.currency,
    },
  });
  return updated;
}

export interface ListClaimsFilters {
  status?: ClaimStatus;
  claimType?: string;
  priority?: string;
  assignedUserId?: string;
  /** Only claims that still need handling (not closed, archived, rejected or paid). */
  openOnly?: boolean;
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
    ...(filters.status
      ? { status: filters.status }
      : filters.openOnly
        ? { status: { notIn: [...TERMINAL_CLAIM_STATUSES] } }
        : {}),
    ...(filters.claimType ? { claimType: filters.claimType } : {}),
    ...(filters.priority ? { priority: filters.priority as never } : {}),
    ...(filters.assignedUserId ? { assignedUserId: filters.assignedUserId } : {}),
    // Every word must match one of the fields, so "Petra Muster" finds
    // first name plus last name.
    ...(filters.search?.trim()
      ? {
          AND: filters.search
            .trim()
            .split(/\s+/)
            .slice(0, 5)
            .map((term) => ({
              OR: [
                { claimNumber: { contains: term, mode: "insensitive" as const } },
                { policyNumber: { contains: term, mode: "insensitive" as const } },
                { customer: { email: { contains: term, mode: "insensitive" as const } } },
                { customer: { firstName: { contains: term, mode: "insensitive" as const } } },
                { customer: { lastName: { contains: term, mode: "insensitive" as const } } },
              ],
            })),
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

/**
 * Claim types for the list filter: the standard ones, then any other type
 * this tenant's claims carry (claims from the API may use their own), so
 * every type the dashboard counts can also be filtered.
 */
export async function listClaimTypes(tenantId: string): Promise<string[]> {
  const rows = await prisma.claim.groupBy({ by: ["claimType"], where: { tenantId, deletedAt: null } });
  const extra = rows.map((r) => r.claimType).filter((t) => !(CLAIM_TYPES as readonly string[]).includes(t)).sort((a, b) => a.localeCompare(b, "de-CH"));
  return [...CLAIM_TYPES, ...extra];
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
      aiRuns: {
        orderBy: { startedAt: "desc" },
        include: { findingReviews: { include: { reviewer: { select: { firstName: true, lastName: true, email: true } } } } },
      },
      messages: { orderBy: { createdAt: "asc" }, include: { authorUser: { select: { id: true, firstName: true, lastName: true } } } },
      ruleResults: { include: { rule: true }, orderBy: { createdAt: "desc" } },
    },
  });
  if (!claim) throw new ForbiddenError("Claim not found in this tenant.");
  // Advisory only, and only ever on the staff-facing detail view — the
  // public intake form must not reveal whether a policy number is valid.
  return { ...claim, coverage: checkPolicyCoverage(claim.policy, claim.incidentDate) };
}

export async function assignClaim(tenantId: string, claimId: string, assigneeUserId: string | null, actorUserId: string) {
  // A deleted claim is out of every view and is not worked on any more.
  const claim = await prisma.claim.findFirst({ where: { id: claimId, tenantId, deletedAt: null } });
  if (!claim) throw new ForbiddenError("Claim not found in this tenant.");

  if (assigneeUserId) {
    // Only people who can work on a claim can be responsible for it.
    const membership = await prisma.membership.findFirst({
      where: { tenantId, userId: assigneeUserId, status: "ACTIVE", role: { in: ["TENANT_ADMIN", "MANAGER", "CLAIMS_AGENT"] } },
    });
    if (!membership) {
      throw new ForbiddenError(
        "Assignee is not an active staff member of this tenant.",
        "Fälle können nur aktiven Sachbearbeitenden, Managern oder Admins zugewiesen werden.",
      );
    }
  }

  const updated = await prisma.claim.update({ where: { id: claim.id, tenantId }, data: { assignedUserId: assigneeUserId } });
  await recordAuditLog({
    tenantId,
    actorUserId,
    action: "CLAIM_ASSIGNED",
    targetType: "Claim",
    targetId: claim.id,
    metadata: { assigneeUserId },
  });
  await emitClaimEvent(tenantId, "claim.updated", updated, { changed: ["assignee"] });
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

type ClaimDetail = Awaited<ReturnType<typeof getClaimForTenant>>;

/** Statuses after which the insurer's financial decision is the claimant's business. */
const DECIDED_STATUSES = new Set(["APPROVED", "SETTLEMENT", "PAID", "CLOSED"]);

/**
 * What a policyholder (role CUSTOMER) may see of their own claim. Built as
 * an allow-list, so a field added to the claim later stays internal until
 * someone decides otherwise: no internal notes, AI analyses, rule results,
 * reserves, coverage hints, status reasons or staff names.
 */
/**
 * A claim in a policyholder's claim list (API). Allow-list like
 * customerClaimView: no priority, reserves, AI status, assignment, staff
 * details or internal keys; approved amount only once decided.
 */
export function customerClaimListItem(claim: Claim) {
  const decided = DECIDED_STATUSES.has(claim.status);
  return {
    id: claim.id,
    claimNumber: claim.claimNumber,
    status: claim.status,
    claimType: claim.claimType,
    incidentDate: claim.incidentDate,
    amountCents: claim.amountCents,
    currency: claim.currency,
    approvedAmountCents: decided ? claim.approvedAmountCents : null,
    createdAt: claim.createdAt,
  };
}

export function customerClaimView(claim: ClaimDetail) {
  const decided = DECIDED_STATUSES.has(claim.status);
  return {
    id: claim.id,
    claimNumber: claim.claimNumber,
    status: claim.status,
    claimType: claim.claimType,
    incidentDate: claim.incidentDate,
    incidentTime: claim.incidentTime,
    location: claim.location,
    description: claim.description,
    policyNumber: claim.policyNumber,
    amountCents: claim.amountCents,
    currency: claim.currency,
    approvedAmountCents: decided ? claim.approvedAmountCents : null,
    deductibleCents: decided ? claim.deductibleCents : null,
    createdAt: claim.createdAt,
    reportedAt: claim.reportedAt,
    customer: {
      id: claim.customer.id,
      firstName: claim.customer.firstName,
      lastName: claim.customer.lastName,
      email: claim.customer.email,
    },
    documents: claim.documents.map((d) => ({
      id: d.id,
      originalFilename: d.originalFilename,
      sanitizedFilename: d.sanitizedFilename,
      mimeType: d.mimeType,
      size: d.size,
      scanStatus: d.scanStatus,
      uploadedAt: d.uploadedAt,
    })),
    statusHistory: claim.statusHistory.map((h) => ({ id: h.id, toStatus: h.toStatus, createdAt: h.createdAt })),
    messages: claim.messages
      .filter((m) => m.visibility === "CUSTOMER")
      .map((m) => ({ id: m.id, authorType: m.authorType, visibility: m.visibility, body: m.body, createdAt: m.createdAt })),
    aiRuns: [] as never[],
    ruleResults: [] as never[],
    assignedAgent: null,
    coverage: null,
  };
}
