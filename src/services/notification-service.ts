import { prisma } from "@/lib/prisma";

export async function createNotification(tenantId: string, userId: string, opts: { type: string; title: string; body: string; claimId?: string }) {
  return prisma.notification.create({
    data: { tenantId, userId, type: opts.type, title: opts.title, body: opts.body, claimId: opts.claimId },
  });
}

/**
 * Notifies the relevant staff for a claim event (spec §16 Notification
 * Center): the assigned agent if the claim has one, otherwise every active
 * staff member of the tenant (TENANT_ADMIN/MANAGER/CLAIMS_AGENT) so a new
 * or unassigned claim is never silently missed.
 */
export async function notifyClaimStaff(
  tenantId: string,
  claimId: string,
  opts: { type: string; title: string; body: string },
): Promise<void> {
  const claim = await prisma.claim.findUnique({ where: { id: claimId }, select: { assignedUserId: true } });

  const recipientUserIds = claim?.assignedUserId
    ? [claim.assignedUserId]
    : (
        await prisma.membership.findMany({
          where: { tenantId, status: "ACTIVE", role: { in: ["TENANT_ADMIN", "MANAGER", "CLAIMS_AGENT"] } },
          select: { userId: true },
        })
      ).map((m) => m.userId);

  await Promise.all(
    recipientUserIds.map((userId) =>
      createNotification(tenantId, userId, { ...opts, claimId }).catch(() => undefined),
    ),
  );
}

/**
 * Tells the people who administer a tenant about something that concerns
 * the account rather than a claim — a colleague activating their access,
 * for instance. Not tied to a claim, so no claimId.
 */
export async function notifyTenantAdmins(
  tenantId: string,
  opts: { type: string; title: string; body: string },
): Promise<void> {
  const admins = await prisma.membership.findMany({
    where: { tenantId, status: "ACTIVE", role: "TENANT_ADMIN" },
    select: { userId: true },
  });

  await Promise.all(
    admins.map(({ userId }) => createNotification(tenantId, userId, opts).catch(() => undefined)),
  );
}

export async function listNotifications(tenantId: string, userId: string) {
  return prisma.notification.findMany({ where: { tenantId, userId }, orderBy: { createdAt: "desc" }, take: 50 });
}

export async function markNotificationRead(tenantId: string, userId: string, notificationId: string) {
  await prisma.notification.updateMany({ where: { id: notificationId, tenantId, userId }, data: { readAt: new Date() } });
}

export async function unreadNotificationCount(tenantId: string, userId: string) {
  return prisma.notification.count({ where: { tenantId, userId, readAt: null } });
}
