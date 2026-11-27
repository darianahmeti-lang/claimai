import { prisma } from "@/lib/prisma";
import { recordAuditLog } from "@/services/audit-service";
import { exportGenerateQueue } from "@/jobs/queue";
import { lockTenantAdmins, otherActiveAdmins } from "@/services/admin-guard";
import type { Prisma } from "@prisma/client";

/**
 * Privacy Center backend (spec §28-33, §172): DSG/GDPR-oriented export,
 * deletion and rectification request workflow. This implements the
 * technical mechanics only — it does not itself constitute legal
 * compliance (see docs/privacy/*.md).
 */
export async function createExportRequest(tenantId: string, requestedById: string) {
  const request = await prisma.privacyRequest.create({
    data: { tenantId, requestedById, type: "EXPORT", status: "PENDING" },
  });
  await exportGenerateQueue.add("generate", { privacyRequestId: request.id, tenantId });
  await recordAuditLog({ tenantId, actorUserId: requestedById, action: "PRIVACY_REQUEST_CREATED", targetType: "PrivacyRequest", targetId: request.id, metadata: { type: "EXPORT" } });
  return request;
}

export class PrivacyTargetNotFoundError extends Error {
  readonly code = "TARGET_NOT_FOUND";
  constructor() {
    super("Der Datensatz wurde in diesem Mandanten nicht gefunden.");
  }
}

/**
 * Every target is looked up inside the caller's tenant before anything is
 * changed. The id comes from the request, so without this check an admin of
 * one insurer could delete another insurer's claims, customers or documents
 * by id. ACCOUNT is the caller's own user (set by the route).
 */
async function assertTargetInTenant(tenantId: string, targetType: "ACCOUNT" | "CUSTOMER" | "CLAIM" | "DOCUMENT", targetId: string) {
  const found =
    targetType === "CLAIM"
      ? await prisma.claim.findFirst({ where: { id: targetId, tenantId, deletedAt: null }, select: { id: true } })
      : targetType === "CUSTOMER"
        ? await prisma.customer.findFirst({ where: { id: targetId, tenantId, deletedAt: null }, select: { id: true } })
        : targetType === "DOCUMENT"
          ? await prisma.document.findFirst({ where: { id: targetId, tenantId, deletedAt: null }, select: { id: true } })
          : await prisma.membership.findFirst({ where: { userId: targetId, tenantId }, select: { id: true } });
  if (!found) throw new PrivacyTargetNotFoundError();
}

/** Claims in these states may be deleted on request; others are still being handled (retention). */
const DELETABLE_CLAIM_STATUSES = ["CLOSED", "ARCHIVED", "REJECTED"] as const;

export class PrivacyRequestRefusedError extends Error {
  readonly code = "DELETION_REFUSED";
}

/**
 * An account that is the last active admin of any of its active tenants
 * cannot be deleted: the tenant would be left without anyone who can manage
 * it (the same rule as for demoting or deactivating the last admin). Runs
 * inside the deleting transaction, with each tenant's admin lock held.
 *
 * Deliberate exception to "filter by the caller's tenant": deleting an
 * account affects every tenant the person belongs to, so all of their admin
 * memberships are checked. Suspended or archived tenants are skipped — no
 * one could appoint another admin there, so they must not block deletion.
 */
async function assertNotLastAdmin(tx: Prisma.TransactionClient, userId: string) {
  const adminTenants = async () =>
    (
      await tx.membership.findMany({
        where: { userId, role: "TENANT_ADMIN", status: "ACTIVE", tenant: { status: "ACTIVE" } },
        select: { tenantId: true },
        orderBy: { tenantId: "asc" }, // same lock order everywhere: no deadlocks
      })
    ).map((m) => m.tenantId);
  // Lock, then read again: an admin appointment that committed in between
  // (role changes take the same lock) is seen and locked as well.
  const locked = new Set<string>();
  for (let round = 0; round < 5; round++) {
    const pending = (await adminTenants()).filter((t) => !locked.has(t));
    if (pending.length === 0) break;
    for (const tenantId of pending) {
      await lockTenantAdmins(tx, tenantId);
      locked.add(tenantId);
    }
  }
  for (const tenantId of await adminTenants()) {
    if (!locked.has(tenantId)) throw new PrivacyRequestRefusedError("Bitte versuchen Sie es erneut.");
    if ((await otherActiveAdmins(tx, tenantId, userId)) === 0) {
      throw new PrivacyRequestRefusedError("Sie sind der letzte aktive Admin eines Mandanten. Ernennen Sie zuerst eine weitere Person zum Admin.");
    }
  }
}

async function assertNoOpenClaims(tx: Prisma.TransactionClient, tenantId: string, customerId: string): Promise<void> {
  const open = await tx.claim.count({ where: { tenantId, customerId, deletedAt: null, status: { notIn: [...DELETABLE_CLAIM_STATUSES] } } });
  if (open > 0) throw new PrivacyRequestRefusedError("Zu dieser Person gibt es inzwischen einen nicht abgeschlossenen Fall.");
}

export async function createDeletionRequest(tenantId: string, requestedById: string, targetType: "ACCOUNT" | "CUSTOMER" | "CLAIM" | "DOCUMENT", targetId: string) {
  await assertTargetInTenant(tenantId, targetType, targetId);

  // Claims tied to an active, unresolved insurance case cannot be deleted
  // outright (legal/contractual retention, spec §31) — they are marked
  // blocked with a reason rather than silently ignored.
  if (targetType === "CLAIM") {
    const claim = await prisma.claim.findFirstOrThrow({ where: { id: targetId, tenantId } });
    if (!(DELETABLE_CLAIM_STATUSES as readonly string[]).includes(claim.status)) {
      const blocked = await prisma.dataDeletionRequest.create({
        data: { tenantId, targetType, targetId, status: "BLOCKED", blockedReason: "Fall ist noch nicht abgeschlossen." },
      });
      return blocked;
    }
  }
  // The same rule for a person: their data stays while one of their claims is still being handled.
  if (targetType === "CUSTOMER") {
    const open = await prisma.claim.count({ where: { tenantId, customerId: targetId, deletedAt: null, status: { notIn: [...DELETABLE_CLAIM_STATUSES] } } });
    if (open > 0) {
      return prisma.dataDeletionRequest.create({
        data: { tenantId, targetType, targetId, status: "BLOCKED", blockedReason: "Zu dieser Person gibt es noch nicht abgeschlossene Fälle." },
      });
    }
  }

  // updateMany with the tenant in the filter: even a bug above could not
  // reach a record of another tenant.
  const request = await prisma.$transaction(async (tx) => {
    if (targetType === "ACCOUNT") await assertNotLastAdmin(tx, targetId);
    const request = await tx.dataDeletionRequest.create({ data: { tenantId, targetType, targetId, status: "PENDING" } });
    // Soft delete now (out of every view at once); the retention job removes
    // or anonymises the records for good after the grace period.
    const now = new Date();
    if (targetType === "CLAIM") {
      // The status again, inside the transaction: a claim reopened since the
      // check above is not deleted (the UPDATE re-reads a row changed meanwhile).
      const { count } = await tx.claim.updateMany({
        where: { id: targetId, tenantId, deletedAt: null, status: { in: [...DELETABLE_CLAIM_STATUSES] } },
        data: { deletedAt: now },
      });
      if (count === 0) throw new PrivacyRequestRefusedError("Der Fall ist nicht mehr abgeschlossen und wird nicht gelöscht.");
      await tx.document.updateMany({ where: { claimId: targetId, tenantId, deletedAt: null }, data: { deletedAt: now } });
    } else if (targetType === "CUSTOMER") {
      // Lock the person: a claim being filed for them at this moment (its
      // insert locks the same row) waits, and one already filed is counted.
      await tx.$queryRaw`SELECT id FROM "Customer" WHERE id = ${targetId} AND "tenantId" = ${tenantId} FOR UPDATE`;
      await assertNoOpenClaims(tx, tenantId, targetId);
      await tx.customer.updateMany({ where: { id: targetId, tenantId }, data: { deletedAt: now } });
      // Their closed claims go with them.
      const claims = await tx.claim.findMany({
        where: { tenantId, customerId: targetId, deletedAt: null, status: { in: [...DELETABLE_CLAIM_STATUSES] } },
        select: { id: true },
      });
      await tx.claim.updateMany({ where: { tenantId, id: { in: claims.map((c) => c.id) }, status: { in: [...DELETABLE_CLAIM_STATUSES] } }, data: { deletedAt: now } });
      await tx.document.updateMany({ where: { tenantId, claimId: { in: claims.map((c) => c.id) }, deletedAt: null }, data: { deletedAt: now } });
      // Once more after the update: a claim reopened meanwhile was skipped by it.
      await assertNoOpenClaims(tx, tenantId, targetId);
      // A portal login of this person ends in this tenant (only the customer
      // membership: a staff role of the same account is not touched). The
      // account itself is deleted only if it has no other active or invited
      // membership anywhere and is no platform administrator.
      const customer = await tx.customer.findFirst({ where: { id: targetId, tenantId }, select: { userId: true } });
      if (customer?.userId) {
        await tx.membership.updateMany({ where: { tenantId, userId: customer.userId, role: "CUSTOMER" }, data: { status: "DISABLED" } });
        const inUse = await tx.membership.count({ where: { userId: customer.userId, status: { in: ["ACTIVE", "INVITED"] } } });
        if (inUse === 0) await tx.user.updateMany({ where: { id: customer.userId, deletedAt: null, globalRole: "USER" }, data: { deletedAt: now } });
      }
    } else if (targetType === "ACCOUNT") {
      await tx.user.update({ where: { id: targetId }, data: { deletedAt: new Date() } });
    } else if (targetType === "DOCUMENT") {
      await tx.document.updateMany({ where: { id: targetId, tenantId }, data: { deletedAt: new Date() } });
    }
    return request;
  });

  await prisma.dataDeletionRequest.update({ where: { id: request.id }, data: { status: "COMPLETED", completedAt: new Date() } });
  await recordAuditLog({ tenantId, actorUserId: requestedById, action: "DATA_DELETED", targetType, targetId });
  return request;
}

export async function getPrivacyRequestStatus(tenantId: string, requestId: string) {
  return prisma.privacyRequest.findFirst({ where: { id: requestId, tenantId }, include: { export: true } });
}
