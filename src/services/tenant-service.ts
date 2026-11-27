import { z } from "zod";
import { lockTenantAdmins, otherActiveAdmins } from "@/services/admin-guard";
import { prisma } from "@/lib/prisma";
import { recordAuditLog } from "@/services/audit-service";
import { generateSecureToken, hashToken, hashPassword, validatePasswordStrength } from "@/security/password";
import { getEmailProvider } from "@/emails";
import { buildInvitationMessage } from "@/emails/templates/auth";
import { AuthError } from "@/services/auth-service";
import { notifyTenantAdmins } from "@/services/notification-service";
import { MIN_RETENTION_DAYS } from "@/domain/retention";

/**
 * Placeholder hash for an invited account that has not set a password yet.
 * Not a valid Argon2 encoding, so `verifyPassword` can never match it —
 * it fails to parse and returns false rather than throwing.
 */
const UNUSABLE_PASSWORD_HASH = "invited-no-password-set";

export class AlreadyMemberError extends Error {
  code = "ALREADY_MEMBER" as const;
}

export class InvalidInvitationError extends Error {
  code = "INVALID_INVITATION" as const;
}

const RETENTION_FLOOR_MESSAGE = `Aufbewahrungsfristen betragen mindestens ${MIN_RETENTION_DAYS} Tage.`;

export const updateTenantSettingsSchema = z.object({
  claimsEmail: z.string().email().nullable().optional(),
  supportEmail: z.string().email().nullable().optional(),
  logoUrl: z.string().url().nullable().optional(),
  primaryColor: z.string().max(20).nullable().optional(),
  // Never below the floor (src/domain/retention.ts).
  claimRetentionDays: z.number().int().min(MIN_RETENTION_DAYS, RETENTION_FLOOR_MESSAGE).nullable().optional(),
  documentRetentionDays: z.number().int().min(MIN_RETENTION_DAYS, RETENTION_FLOOR_MESSAGE).nullable().optional(),
  auditLogRetentionDays: z.number().int().min(MIN_RETENTION_DAYS, RETENTION_FLOOR_MESSAGE).nullable().optional(),
  aiOutputRetentionDays: z.number().int().positive().nullable().optional(),
  aiProvider: z.enum(["mock", "openai", "anthropic"]).nullable().optional(),
  aiDataRetentionMode: z.enum(["no_training", "provider_default"]).optional(),
  dataRegion: z.enum(["CH", "EU", "OTHER"]).optional(),
  /** Every member must use a second factor (src/server/mfa-policy.ts). */
  requireMfa: z.boolean().optional(),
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

/** How long an invitation link stays usable. */
export const INVITATION_TTL_DAYS = 7;

/**
 * Invites someone to work on a tenant (spec §5). ClaimAI is sold to
 * insurers, so nobody onboards themselves: a super admin creates the
 * insurer's tenant and invites its first admin, who invites the rest of
 * the claims department from here.
 *
 * The raw token exists only inside the email. What is stored is its
 * SHA-256 hash, on the membership row — so accepting the invitation
 * resolves the tenant and the role from that row and never from anything
 * the caller supplies.
 *
 * Re-inviting someone replaces the outstanding token, which invalidates
 * any link sent earlier.
 */
export async function inviteUserToTenant(tenantId: string, actorUserId: string | null, email: string, role: string) {
  const tenant = await prisma.tenant.findUniqueOrThrow({ where: { id: tenantId } });

  const user = await prisma.user.upsert({
    where: { email: email.toLowerCase() },
    create: { email: email.toLowerCase(), passwordHash: UNUSABLE_PASSWORD_HASH, firstName: null, lastName: null },
    update: {},
  });

  const existing = await prisma.membership.findUnique({ where: { userId_tenantId: { userId: user.id, tenantId } } });
  if (existing?.status === "ACTIVE") {
    throw new AlreadyMemberError("Diese Person ist bereits für diesen Mandanten freigeschaltet.");
  }

  const token = generateSecureToken(32);
  const invite = {
    role: role as never,
    status: "INVITED" as const,
    invitedAt: new Date(),
    inviteTokenHash: hashToken(token),
    inviteExpiresAt: new Date(Date.now() + INVITATION_TTL_DAYS * 86_400_000),
    acceptedAt: null,
  };

  const membership = await prisma.membership.upsert({
    where: { userId_tenantId: { userId: user.id, tenantId } },
    create: { userId: user.id, tenantId, ...invite },
    update: invite,
  });

  await getEmailProvider().send(buildInvitationMessage(user.email, token, tenant.name, INVITATION_TTL_DAYS));

  await recordAuditLog({ tenantId, actorUserId, action: "USER_INVITED", targetType: "User", targetId: user.id, metadata: { role } });
  return membership;
}

export const acceptInvitationSchema = z.object({
  token: z.string().min(10),
  password: z.string().min(1),
  firstName: z.string().min(1).max(100),
  lastName: z.string().min(1).max(100),
});

/**
 * Completes an invitation: sets the password, confirms the address (the
 * invitation was delivered to it, which is the same proof the separate
 * verification mail provides) and activates the membership.
 *
 * Every rejection returns the same error on purpose. Distinguishing
 * "expired" from "already used" from "never existed" would let someone
 * holding a guessed token learn something about the account behind it.
 */
export async function acceptInvitation(input: z.infer<typeof acceptInvitationSchema>) {
  const strength = validatePasswordStrength(input.password);
  if (!strength.valid) throw new AuthError("WEAK_PASSWORD", strength.reason!);

  const membership = await prisma.membership.findUnique({
    where: { inviteTokenHash: hashToken(input.token) },
    include: { user: true, tenant: true },
  });

  const usable =
    membership &&
    membership.status === "INVITED" &&
    membership.acceptedAt === null &&
    membership.inviteExpiresAt !== null &&
    membership.inviteExpiresAt > new Date();

  if (!usable) {
    throw new InvalidInvitationError("Diese Einladung ist ungültig oder abgelaufen.");
  }
  if (membership.tenant.status !== "ACTIVE") {
    throw new InvalidInvitationError("Diese Einladung ist ungültig oder abgelaufen.");
  }

  const passwordHash = await hashPassword(input.password);

  await prisma.$transaction([
    prisma.user.update({
      where: { id: membership.userId },
      data: {
        passwordHash,
        firstName: input.firstName,
        lastName: input.lastName,
        // The invitation reached this address, so it is confirmed.
        emailVerifiedAt: membership.user.emailVerifiedAt ?? new Date(),
        failedLoginAttempts: 0,
        lockedUntil: null,
      },
    }),
    prisma.membership.update({
      where: { id: membership.id },
      data: {
        status: "ACTIVE",
        acceptedAt: new Date(),
        // Single use: the token is spent the moment it works.
        inviteTokenHash: null,
        inviteExpiresAt: null,
      },
    }),
  ]);

  await recordAuditLog({
    tenantId: membership.tenantId,
    actorUserId: membership.userId,
    action: "USER_INVITATION_ACCEPTED",
    targetType: "User",
    targetId: membership.userId,
    metadata: { role: membership.role },
  });

  await notifyTenantAdmins(membership.tenantId, {
    type: "USER_JOINED",
    title: `${input.firstName} ${input.lastName} hat den Zugang aktiviert`,
    body: `Rolle: ${membership.role}`,
  }).catch(() => undefined);

  return { userId: membership.userId, tenantId: membership.tenantId };
}

export class RoleChangeRefusedError extends Error {
  readonly code = "ROLE_CHANGE_REFUSED";
}

export async function changeUserRole(tenantId: string, actorUserId: string, targetUserId: string, role: string) {
  const current = await prisma.membership.findUnique({ where: { userId_tenantId: { userId: targetUserId, tenantId } } });
  if (!current) throw new RoleChangeRefusedError("Diese Person ist nicht Mitglied dieses Mandanten.");
  // A policyholder's portal access is not a staff account.
  if (current.role === "CUSTOMER") {
    throw new RoleChangeRefusedError("Die Rolle eines Kundenzugangs kann nicht geändert werden.");
  }
  // Never leave a tenant without an administrator — including by demoting
  // oneself, and also under concurrent changes: every role change takes the
  // tenant's admin lock and decides from the membership as it is under the
  // lock, not as it was read before.
  const updated = await prisma.$transaction(async (tx) => {
    await lockTenantAdmins(tx, tenantId);
    const locked = await tx.membership.findUniqueOrThrow({ where: { userId_tenantId: { userId: targetUserId, tenantId } } });
    const demotesAdmin = locked.role === "TENANT_ADMIN" && locked.status === "ACTIVE" && role !== "TENANT_ADMIN";
    if (demotesAdmin) {
      if ((await otherActiveAdmins(tx, tenantId, targetUserId)) === 0) {
        throw new RoleChangeRefusedError("Der Mandant braucht mindestens einen aktiven Admin. Ernennen Sie zuerst eine weitere Person zum Admin.");
      }
    }
    return tx.membership.update({
      where: { userId_tenantId: { userId: targetUserId, tenantId } },
      data: { role: role as never },
    });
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

/**
 * Deactivates or reactivates a person's access to this tenant (offboarding).
 * The membership is kept for the record; a deactivated person can no longer
 * open the tenant from their next request on, and their open sessions end
 * unless they still work for another tenant. Nobody can
 * deactivate themselves, and the last active admin stays.
 */
export async function setMemberActive(tenantId: string, actorUserId: string, targetUserId: string, active: boolean) {
  const current = await prisma.membership.findUnique({ where: { userId_tenantId: { userId: targetUserId, tenantId } } });
  if (!current) throw new RoleChangeRefusedError("Diese Person ist nicht Mitglied dieses Mandanten.");
  if (targetUserId === actorUserId) throw new RoleChangeRefusedError("Sie können Ihren eigenen Zugang nicht deaktivieren.");
  if (active && current.status !== "DISABLED") return current;
  // An invitation that was cancelled before it was accepted is not turned
  // into access: the person has to be invited (and accept) again.
  if (active && current.invitedAt && !current.acceptedAt) {
    throw new RoleChangeRefusedError("Diese Einladung wurde nie angenommen. Bitte laden Sie die Person erneut ein.");
  }
  if (!active && current.status === "DISABLED") return current;

  const updated = await prisma.$transaction(async (tx) => {
    // Decided under the tenant's admin lock from the current row (see changeUserRole).
    await lockTenantAdmins(tx, tenantId);
    const locked = await tx.membership.findUniqueOrThrow({ where: { id: current.id } });
    const deactivatesAdmin = !active && locked.role === "TENANT_ADMIN" && locked.status === "ACTIVE";
    if (deactivatesAdmin) {
      if ((await otherActiveAdmins(tx, tenantId, targetUserId)) === 0) {
        throw new RoleChangeRefusedError("Der Mandant braucht mindestens einen aktiven Admin.");
      }
    }
    return tx.membership.update({
      where: { id: current.id },
      data: active
        ? { status: "ACTIVE" }
        : // An open invitation dies with the deactivation.
          { status: "DISABLED", inviteTokenHash: null, inviteExpiresAt: null },
    });
  });
  if (!active) {
    // Access to this tenant ends with the membership (checked on every
    // request). Sessions are not tenant-bound, so they are only ended when
    // the person has no other active tenant: one insurer must not log a
    // person out of another insurer's workspace.
    const otherTenants = await prisma.membership.count({
      where: { userId: targetUserId, status: "ACTIVE", tenantId: { not: tenantId } },
    });
    if (otherTenants === 0) {
      await prisma.session.updateMany({ where: { userId: targetUserId, revokedAt: null }, data: { revokedAt: new Date() } });
    }
  }
  await recordAuditLog({
    tenantId,
    actorUserId,
    action: active ? "USER_REACTIVATED" : "USER_DEACTIVATED",
    targetType: "User",
    targetId: targetUserId,
    metadata: { role: current.role, previousStatus: current.status },
  });
  return updated;
}
