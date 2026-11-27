import type { Prisma } from "@prisma/client";

/**
 * "A tenant keeps at least one active admin" (S8, S15), safe against
 * concurrent changes: the check and the change run in one transaction that
 * first takes a per-tenant lock, so two admins demoting, deactivating or
 * deleting each other at the same moment cannot both pass the check.
 * The lock is a Postgres transaction-level advisory lock; it is released at
 * commit or rollback.
 */
export async function lockTenantAdmins(tx: Prisma.TransactionClient, tenantId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`tenant-admins:${tenantId}`}, 0))`;
}

/** Active admins of the tenant other than `exceptUserId`, not counting deleted accounts. */
export async function otherActiveAdmins(tx: Prisma.TransactionClient, tenantId: string, exceptUserId: string) {
  return tx.membership.count({
    where: { tenantId, role: "TENANT_ADMIN", status: "ACTIVE", userId: { not: exceptUserId }, user: { deletedAt: null } },
  });
}
