import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { recordAuditLog } from "@/services/audit-service";

export const updateTenantSettingsSchema = z.object({
  claimsEmail: z.string().email().nullable().optional(),
  supportEmail: z.string().email().nullable().optional(),
  logoUrl: z.string().url().nullable().optional(),
  primaryColor: z.string().max(20).nullable().optional(),
  claimRetentionDays: z.number().int().positive().nullable().optional(),
  documentRetentionDays: z.number().int().positive().nullable().optional(),
  auditLogRetentionDays: z.number().int().positive().nullable().optional(),
  aiOutputRetentionDays: z.number().int().positive().nullable().optional(),
  aiProvider: z.enum(["mock", "openai", "anthropic"]).nullable().optional(),
  aiDataRetentionMode: z.enum(["no_training", "provider_default"]).optional(),
  dataRegion: z.enum(["CH", "EU", "OTHER"]).optional(),
});

export type UpdateTenantSettingsInput = z.infer<typeof updateTenantSettingsSchema>;

export async function updateTenantSettings(tenantId: string, actorUserId: string, input: UpdateTenantSettingsInput) {
  const updated = await prisma.tenant.update({ where: { id: tenantId }, data: input });
  await recordAuditLog({
    tenantId,
    actorUserId,
    action: "TENANT_SETTINGS_CHANGED",
    targetType: "Tenant",
    targetId: tenantId,
    metadata: { fields: Object.keys(input) },
  });
  return updated;
}

export async function inviteUserToTenant(tenantId: string, actorUserId: string, email: string, role: string) {
  const user = await prisma.user.upsert({
    where: { email: email.toLowerCase() },
    create: { email: email.toLowerCase(), passwordHash: "PENDING_INVITE", firstName: null, lastName: null },
    update: {},
  });

  const membership = await prisma.membership.upsert({
    where: { userId_tenantId: { userId: user.id, tenantId } },
    create: { userId: user.id, tenantId, role: role as never, status: "INVITED", invitedAt: new Date() },
    update: { role: role as never, status: "INVITED", invitedAt: new Date() },
  });

  await recordAuditLog({ tenantId, actorUserId, action: "USER_INVITED", targetType: "User", targetId: user.id, metadata: { role } });
  return membership;
}

export async function changeUserRole(tenantId: string, actorUserId: string, targetUserId: string, role: string) {
  const updated = await prisma.membership.update({
    where: { userId_tenantId: { userId: targetUserId, tenantId } },
    data: { role: role as never },
  });
  await recordAuditLog({ tenantId, actorUserId, action: "ROLE_CHANGED", targetType: "User", targetId: targetUserId, metadata: { role } });
  return updated;
}

export async function listTenantMembers(tenantId: string) {
  return prisma.membership.findMany({
    where: { tenantId },
    include: { user: { select: { id: true, email: true, firstName: true, lastName: true, mfaEnabled: true, emailVerifiedAt: true } } },
    orderBy: { createdAt: "asc" },
  });
}
