import { prisma } from "@/lib/prisma";

export async function createNotification(tenantId: string, userId: string, opts: { type: string; title: string; body: string; claimId?: string }) {
  return prisma.notification.create({
    data: { tenantId, userId, type: opts.type, title: opts.title, body: opts.body, claimId: opts.claimId },
  });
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
