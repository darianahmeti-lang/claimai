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

export async function createDeletionRequest(tenantId: string, requestedById: string, targetType: "ACCOUNT" | "CUSTOMER" | "CLAIM" | "DOCUMENT", targetId: string) {
  await assertTargetInTenant(tenantId, targetType, targetId);

  // Claims tied to an active, unresolved insurance case cannot be deleted
  // outright (legal/contractual retention, spec §31) — they are marked
  // blocked with a reason rather than silently ignored.
  if (targetType === "CLAIM") {
    const claim = await prisma.claim.findFirstOrThrow({ where: { id: targetId, tenantId } });
    if (!["CLOSED", "ARCHIVED", "REJECTED"].includes(claim.status)) {
      const blocked = await prisma.dataDeletionRequest.create({
        data: { tenantId, targetType, targetId, status: "BLOCKED", blockedReason: "Fall ist noch nicht abgeschlossen." },
      });
      return blocked;
    }
  }

  // updateMany with the tenant in the filter: even a bug above could not
  // reach a record of another tenant.
  const request = await prisma.$transaction(async (tx) => {
    if (targetType === "ACCOUNT") await assertNotLastAdmin(tx, targetId);
    const request = await tx.dataDeletionRequest.create({ data: { tenantId, targetType, targetId, status: "PENDING" } });
    if (targetType === "CLAIM") {
      await tx.claim.updateMany({ where: { id: targetId, tenantId }, data: { deletedAt: new Date() } });
    } else if (targetType === "CUSTOMER") {
      await tx.customer.updateMany({ where: { id: targetId, tenantId }, data: { deletedAt: new Date() } });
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
