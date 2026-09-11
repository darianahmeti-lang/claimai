import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { hashPassword, verifyPassword, validatePasswordStrength, generateSecureToken, hashToken } from "@/security/password";
import { recordAuditLog } from "@/services/audit-service";
import { revokeAllSessionsForUser } from "@/security/session";
import { getEmailProvider } from "@/emails";
import { buildVerifyEmailMessage, buildPasswordResetMessage } from "@/emails/templates/auth";
import * as OTPAuth from "otpauth";
import crypto from "node:crypto";

export const registerSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
  firstName: z.string().min(1).max(100),
  lastName: z.string().min(1).max(100),
  tenantName: z.string().min(2).max(150).optional(),
});

const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MINUTES = 15;
const EMAIL_VERIFICATION_TTL_HOURS = 24;
const PASSWORD_RESET_TTL_MINUTES = 60;

export class AuthError extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

/**
 * Registers a new user and, if `tenantName` is provided, creates a fresh
 * tenant with this user as TENANT_ADMIN (the "sign up your own company"
 * path). Passwords are Argon2id-hashed; nothing sensitive is logged.
 */
export async function registerUser(input: z.infer<typeof registerSchema>) {
  const strength = validatePasswordStrength(input.password);
  if (!strength.valid) throw new AuthError("WEAK_PASSWORD", strength.reason!);

  const existing = await prisma.user.findUnique({ where: { email: input.email.toLowerCase() } });
  if (existing) {
    // Do not reveal account existence in the response (spec §176); the
    // caller should show a generic "check your email" message either way.
    return { userId: existing.id, alreadyExisted: true };
  }

  const passwordHash = await hashPassword(input.password);

  const user = await prisma.$transaction(async (tx) => {
    const created = await tx.user.create({
      data: {
        email: input.email.toLowerCase(),
        passwordHash,
        firstName: input.firstName,
        lastName: input.lastName,
      },
    });

    if (input.tenantName) {
      const slug = slugify(input.tenantName) + "-" + created.id.slice(0, 6);
      const tenant = await tx.tenant.create({ data: { name: input.tenantName, slug } });
      await tx.membership.create({ data: { userId: created.id, tenantId: tenant.id, role: "TENANT_ADMIN" } });
    }

    return created;
  });

  await sendVerificationEmail(user.id, user.email);

  await recordAuditLog({ actorUserId: user.id, action: "USER_REGISTERED", targetType: "User", targetId: user.id });

  return { userId: user.id, alreadyExisted: false };
}

function slugify(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "").slice(0, 60);
}

export async function sendVerificationEmail(userId: string, email: string) {
  const token = generateSecureToken(32);
  await prisma.emailVerificationToken.create({
    data: { userId, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + EMAIL_VERIFICATION_TTL_HOURS * 3600_000) },
  });
  await getEmailProvider().send(buildVerifyEmailMessage(email, token));
}

export async function verifyEmail(token: string): Promise<void> {
  const record = await prisma.emailVerificationToken.findUnique({ where: { tokenHash: hashToken(token) } });
  if (!record || record.usedAt || record.expiresAt < new Date()) {
    throw new AuthError("INVALID_TOKEN", "Dieser Bestätigungslink ist ungültig oder abgelaufen.");
  }
  await prisma.$transaction([
    prisma.emailVerificationToken.update({ where: { id: record.id }, data: { usedAt: new Date() } }),
    prisma.user.update({ where: { id: record.userId }, data: { emailVerifiedAt: new Date() } }),
  ]);
  await recordAuditLog({ actorUserId: record.userId, action: "EMAIL_VERIFIED", targetType: "User", targetId: record.userId });
}

export interface LoginResult {
  status: "SUCCESS" | "MFA_REQUIRED" | "INVALID_CREDENTIALS" | "LOCKED" | "EMAIL_NOT_VERIFIED";
  userId?: string;
}

/** Verifies credentials and enforces progressive lockout (spec §6, §24). */
export async function verifyCredentials(email: string, password: string, ip: string | null): Promise<LoginResult> {
  const user = await prisma.user.findUnique({ where: { email: email.toLowerCase() } });
  if (!user || user.deletedAt) {
    await recordAuditLog({ action: "FAILED_LOGIN", metadata: { email }, ip, result: "FAILURE" });
    return { status: "INVALID_CREDENTIALS" };
  }

  if (user.lockedUntil && user.lockedUntil > new Date()) {
    await recordAuditLog({ actorUserId: user.id, action: "FAILED_LOGIN", ip, result: "FAILURE", metadata: { reason: "locked" } });
    return { status: "LOCKED" };
  }

  const valid = await verifyPassword(user.passwordHash, password);
  if (!valid) {
    const attempts = user.failedLoginAttempts + 1;
    const shouldLock = attempts >= MAX_FAILED_ATTEMPTS;
    await prisma.user.update({
      where: { id: user.id },
      data: {
        failedLoginAttempts: shouldLock ? 0 : attempts,
        lockedUntil: shouldLock ? new Date(Date.now() + LOCKOUT_MINUTES * 60_000) : undefined,
      },
    });
    await recordAuditLog({ actorUserId: user.id, action: "FAILED_LOGIN", ip, result: "FAILURE" });
    return shouldLock ? { status: "LOCKED" } : { status: "INVALID_CREDENTIALS" };
  }

  await prisma.user.update({ where: { id: user.id }, data: { failedLoginAttempts: 0, lockedUntil: null } });

  // Checked only after the password is confirmed correct: telling an
  // unauthenticated caller "this address exists but is unverified" would
  // otherwise turn login into an account-enumeration oracle (spec §176).
  if (!user.emailVerifiedAt) {
    await recordAuditLog({ actorUserId: user.id, action: "FAILED_LOGIN", ip, result: "FAILURE", metadata: { reason: "email_not_verified" } });
    return { status: "EMAIL_NOT_VERIFIED", userId: user.id };
  }

  if (user.mfaEnabled) return { status: "MFA_REQUIRED", userId: user.id };

  await recordAuditLog({ actorUserId: user.id, action: "USER_LOGIN", ip });
  return { status: "SUCCESS", userId: user.id };
}

export async function verifyMfaCode(userId: string, code: string): Promise<boolean> {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user?.mfaSecretEncrypted) return false;

  const totp = new OTPAuth.TOTP({
    issuer: "ClaimAI",
    label: user.email,
    secret: OTPAuth.Secret.fromBase32(decryptMfaSecret(user.mfaSecretEncrypted)),
  });
  const delta = totp.validate({ token: code, window: 1 });
  if (delta !== null) return true;

  // Recovery code fallback.
  const hashedInput = hashToken(code.trim());
  if (user.mfaRecoveryCodesHashed.includes(hashedInput)) {
    await prisma.user.update({
      where: { id: user.id },
      data: { mfaRecoveryCodesHashed: user.mfaRecoveryCodesHashed.filter((c) => c !== hashedInput) },
    });
    return true;
  }
  return false;
}

// MFA secrets are encrypted at rest with an app-level symmetric key derived
// from SESSION_SECRET (AES-256-GCM). In production this key should come
// from a dedicated secrets manager / KMS rather than being derived from
// another application secret.
function mfaKey(): Buffer {
  return crypto.createHash("sha256").update(process.env.SESSION_SECRET ?? "dev").digest();
}

export function encryptMfaSecret(base32Secret: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", mfaKey(), iv);
  const encrypted = Buffer.concat([cipher.update(base32Secret, "utf-8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, encrypted]).toString("base64");
}

export function decryptMfaSecret(payload: string): string {
  const buf = Buffer.from(payload, "base64");
  const iv = buf.subarray(0, 12);
  const tag = buf.subarray(12, 28);
  const encrypted = buf.subarray(28);
  const decipher = crypto.createDecipheriv("aes-256-gcm", mfaKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf-8");
}

export async function beginMfaSetup(userId: string) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  const secret = new OTPAuth.Secret({ size: 20 });
  const totp = new OTPAuth.TOTP({ issuer: "ClaimAI", label: user.email, secret });
  return { otpauthUrl: totp.toString(), base32Secret: secret.base32 };
}

export async function confirmMfaSetup(userId: string, base32Secret: string, code: string): Promise<string[]> {
  const totp = new OTPAuth.TOTP({ issuer: "ClaimAI", label: userId, secret: OTPAuth.Secret.fromBase32(base32Secret) });
  if (totp.validate({ token: code, window: 1 }) === null) {
    throw new AuthError("INVALID_MFA_CODE", "Der Code ist ungültig.");
  }

  const recoveryCodes = Array.from({ length: 10 }, () => generateSecureToken(6).slice(0, 10));
  await prisma.user.update({
    where: { id: userId },
    data: {
      mfaEnabled: true,
      mfaSecretEncrypted: encryptMfaSecret(base32Secret),
      mfaRecoveryCodesHashed: recoveryCodes.map(hashToken),
    },
  });
  await revokeAllSessionsForUser(userId);
  await recordAuditLog({ actorUserId: userId, action: "MFA_ENABLED", targetType: "User", targetId: userId });
  return recoveryCodes;
}

export async function disableMfa(userId: string): Promise<void> {
  await prisma.user.update({ where: { id: userId }, data: { mfaEnabled: false, mfaSecretEncrypted: null, mfaRecoveryCodesHashed: [] } });
  await revokeAllSessionsForUser(userId);
  await recordAuditLog({ actorUserId: userId, action: "MFA_DISABLED", targetType: "User", targetId: userId });
}

export async function requestPasswordReset(email: string): Promise<void> {
  const user = await prisma.user.findUnique({ where: { email: email.toLowerCase() } });
  if (!user) return; // never reveal account existence (spec §176)

  const token = generateSecureToken(32);
  await prisma.passwordResetToken.create({
    data: { userId: user.id, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + PASSWORD_RESET_TTL_MINUTES * 60_000) },
  });
  await getEmailProvider().send(buildPasswordResetMessage(user.email, token));
  await recordAuditLog({ actorUserId: user.id, action: "PASSWORD_RESET_REQUESTED", targetType: "User", targetId: user.id });
}

export async function completePasswordReset(token: string, newPassword: string): Promise<void> {
  const strength = validatePasswordStrength(newPassword);
  if (!strength.valid) throw new AuthError("WEAK_PASSWORD", strength.reason!);

  const record = await prisma.passwordResetToken.findUnique({ where: { tokenHash: hashToken(token) } });
  if (!record || record.usedAt || record.expiresAt < new Date()) {
    throw new AuthError("INVALID_TOKEN", "Dieser Link ist ungültig oder abgelaufen.");
  }

  const passwordHash = await hashPassword(newPassword);
  await prisma.$transaction([
    prisma.passwordResetToken.update({ where: { id: record.id }, data: { usedAt: new Date() } }),
    prisma.user.update({ where: { id: record.userId }, data: { passwordHash, failedLoginAttempts: 0, lockedUntil: null } }),
  ]);
  await revokeAllSessionsForUser(record.userId);
  await recordAuditLog({ actorUserId: record.userId, action: "PASSWORD_RESET_COMPLETED", targetType: "User", targetId: record.userId });
}
