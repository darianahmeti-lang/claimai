import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
import { logger } from "@/lib/logger";
import { getStorageProvider } from "@/storage";
import { recordAuditLog } from "@/services/audit-service";
import { anonymisedEmail, ANONYMISED_EMAIL_SUFFIX } from "@/lib/privacy";
import { effectiveRetentionDays } from "@/domain/retention";

const DEFAULT_CLAIM_RETENTION_DAYS = 365 * 10; // insurance claims: long default, tenant-configurable
const DEFAULT_DOCUMENT_RETENTION_DAYS = 365 * 10;
const DEFAULT_AUDIT_RETENTION_DAYS = 365 * 10;
/** Time between "deleted" (hidden everywhere) and the final removal; allows undoing a mistaken deletion. */
export const HARD_DELETE_GRACE_DAYS = 30;
/** Sent, failed or cancelled e-mails are operational records; the recipient address is kept only this long. */
export const EMAIL_EVENT_RETENTION_DAYS = 90;
/**
 * Audit entries without a tenant (failed logins with IP address, account
 * anonymisation, platform administration). No tenant setting applies to them.
 */
export const PLATFORM_AUDIT_RETENTION_DAYS = 365;
/** Audit actions whose stored free-text reason may name people; the reason is removed with the claim. */
const AUDIT_ACTIONS_WITH_REASON = ["CLAIM_STATUS_CHANGED", "CLAIM_REOPENED"];
/** A handler's reason for overriding an AI analysis or dismissing one of its findings (recorded against the AI run, with the claim's ID). */
const AI_RUN_ACTIONS_WITH_REASON = ["AI_DECISION_OVERRIDDEN", "AI_FINDING_REVIEWED"];
const FREE_TEXT_KEYS = ["reason", "overrideReason"];
const OPEN_CLAIM = { deletedAt: null, status: { notIn: ["CLOSED" as const, "ARCHIVED" as const, "REJECTED" as const] } };
const BATCH = 200;

/**
 * Retention worker (spec §30-31, §171).
 *
 * 1. Closed and archived claims past the tenant's retention are soft-deleted
 *    together with their documents (hidden from every view at once).
 * 2. After HARD_DELETE_GRACE_DAYS everything soft-deleted is removed for good:
 *    claims with their documents (and stored files), messages, AI runs,
 *    status history, rule results, questions to claimants, notifications and
 *    e-mail records; customers without remaining claims; customers that
 *    still have claims and deleted user accounts are anonymised (the rows stay
 *    so that audit entries keep pointing somewhere, but no personal data does).
 * 3. Documents past their own retention window are soft-deleted.
 * 4. E-mail records and audit entries past their retention are deleted.
 *
 * Tenant retention periods never go below MIN_RETENTION_DAYS
 * (src/domain/retention.ts). Removing claims, documents, customers and
 * accounts is audited. A failing step leaves its record for the next run
 * instead of stopping the job.
 */
export async function runRetentionCleanup(now = new Date()): Promise<void> {
  const tenants = await prisma.tenant.findMany();
  const hardDeleteCutoff = new Date(now.getTime() - HARD_DELETE_GRACE_DAYS * 86_400_000);
  const emailCutoff = new Date(now.getTime() - EMAIL_EVENT_RETENTION_DAYS * 86_400_000);

  for (const tenant of tenants) {
    const claimCutoff = new Date(now.getTime() - effectiveRetentionDays(tenant.claimRetentionDays, DEFAULT_CLAIM_RETENTION_DAYS) * 86_400_000);
    const documentCutoff = new Date(now.getTime() - effectiveRetentionDays(tenant.documentRetentionDays, DEFAULT_DOCUMENT_RETENTION_DAYS) * 86_400_000);
    const auditCutoff = new Date(now.getTime() - effectiveRetentionDays(tenant.auditLogRetentionDays, DEFAULT_AUDIT_RETENTION_DAYS) * 86_400_000);

    // 1. Soft-delete claims past retention that are already CLOSED/ARCHIVED, with their documents.
    const claimsToSoftDelete = await prisma.claim.findMany({
      where: { tenantId: tenant.id, deletedAt: null, status: { in: ["CLOSED", "ARCHIVED"] }, closedAt: { lt: claimCutoff } },
      select: { id: true },
    });
    if (claimsToSoftDelete.length > 0) {
      const ids = claimsToSoftDelete.map((c) => c.id);
      await prisma.claim.updateMany({ where: { tenantId: tenant.id, id: { in: ids } }, data: { deletedAt: now } });
      await prisma.document.updateMany({ where: { tenantId: tenant.id, claimId: { in: ids }, deletedAt: null }, data: { deletedAt: now } });
      for (const id of ids) {
        await recordAuditLog({ tenantId: tenant.id, action: "DATA_DELETED", targetType: "Claim", targetId: id, metadata: { stage: "soft", reason: "retention" } });
      }
    }

    // 2a. Remove claims soft-deleted longer than the grace period.
    const claimsToRemove = await prisma.claim.findMany({
      where: { tenantId: tenant.id, deletedAt: { not: null, lt: hardDeleteCutoff } },
      select: { id: true, documents: { select: { id: true, storageKey: true } } },
      take: BATCH,
    });
    for (const claim of claimsToRemove) {
      try {
        for (const doc of claim.documents) await getStorageProvider().deleteObject(doc.storageKey);
        // Audit entries stay (they record what happened), but the free-text
        // reasons for status changes may name people and go with the claim.
        const withReason = await prisma.auditLog.findMany({
          where: {
            tenantId: tenant.id,
            OR: [
              { targetType: "Claim", targetId: claim.id, action: { in: AUDIT_ACTIONS_WITH_REASON } },
              { targetType: "AIRun", action: { in: AI_RUN_ACTIONS_WITH_REASON }, metadata: { path: ["claimId"], equals: claim.id } },
            ],
          },
          select: { id: true, metadata: true },
        });
        await prisma.$transaction([
          prisma.notification.deleteMany({ where: { tenantId: tenant.id, claimId: claim.id } }),
          prisma.emailEvent.deleteMany({ where: { tenantId: tenant.id, claimId: claim.id } }),
          ...withReason.map((entry) => {
            const kept = Object.fromEntries(Object.entries((entry.metadata ?? {}) as Record<string, unknown>).filter(([key]) => !FREE_TEXT_KEYS.includes(key)));
            return prisma.auditLog.updateMany({ where: { tenantId: tenant.id, id: entry.id }, data: { metadata: { ...kept, reasonRemoved: true } as Prisma.InputJsonObject } });
          }),
          // Cascades: documents, messages, AI runs, status history, rule results, claimant requests.
          prisma.claim.deleteMany({ where: { tenantId: tenant.id, id: claim.id } }),
        ]);
        await recordAuditLog({ tenantId: tenant.id, action: "DATA_DELETED", targetType: "Claim", targetId: claim.id, metadata: { stage: "hard", documents: claim.documents.length } });
      } catch (err) {
        logger.error("retention.claim_removal_failed", { claimId: claim.id, error: err instanceof Error ? err.name : "unknown" });
      }
    }

    // 2b. Remove single documents soft-deleted longer than the grace period.
    const documentsToRemove = await prisma.document.findMany({
      where: { tenantId: tenant.id, deletedAt: { not: null, lt: hardDeleteCutoff } },
      take: BATCH,
    });
    for (const doc of documentsToRemove) {
      try {
        await getStorageProvider().deleteObject(doc.storageKey);
        await prisma.document.deleteMany({ where: { tenantId: tenant.id, id: doc.id } });
        await recordAuditLog({ tenantId: tenant.id, action: "DATA_DELETED", targetType: "Document", targetId: doc.id, metadata: { stage: "hard" } });
      } catch (err) {
        logger.error("retention.document_removal_failed", { documentId: doc.id, error: err instanceof Error ? err.name : "unknown" });
      }
    }

    // 2c. Customers soft-deleted longer than the grace period. Removed as soon
    // as no claim refers to them any more (also when anonymised in an earlier
    // run); while claims still do, anonymised: no name, contact, address or
    // policy is left.
    const removable = await prisma.customer.findMany({
      where: { tenantId: tenant.id, deletedAt: { not: null, lt: hardDeleteCutoff }, claims: { none: {} } },
      select: { id: true },
      take: BATCH,
    });
    for (const c of removable) {
      try {
        await handOverSharedPolicies(tenant.id, c.id);
        await prisma.customer.deleteMany({ where: { tenantId: tenant.id, id: c.id } }); // remaining policies cascade
        await recordAuditLog({ tenantId: tenant.id, action: "DATA_DELETED", targetType: "Customer", targetId: c.id, metadata: { stage: "hard" } });
      } catch (err) {
        logger.error("retention.customer_removal_failed", { customerId: c.id, error: err instanceof Error ? err.name : "unknown" });
      }
    }
    // Not while one of their claims is still being handled (e.g. a record
    // deleted before that rule existed): the claim needs the contact.
    const toAnonymise = await prisma.customer.findMany({
      where: {
        tenantId: tenant.id,
        deletedAt: { not: null, lt: hardDeleteCutoff },
        AND: [{ claims: { some: {} } }, { claims: { none: OPEN_CLAIM } }],
        NOT: { email: { endsWith: ANONYMISED_EMAIL_SUFFIX } },
      },
      select: { id: true },
      take: BATCH,
    });
    for (const c of toAnonymise) {
      try {
        await handOverSharedPolicies(tenant.id, c.id);
        await prisma.$transaction([
          // Their own claims keep their row; the policy link is cleared by the database (ON DELETE SET NULL).
          prisma.policy.deleteMany({ where: { tenantId: tenant.id, customerId: c.id } }),
          prisma.customer.updateMany({
            where: { tenantId: tenant.id, id: c.id },
            data: { firstName: "Gelöscht", lastName: "", email: anonymisedEmail(c.id), phone: null, addressLine: null, city: null, postalCode: null, country: null, userId: null },
          }),
        ]);
        await recordAuditLog({ tenantId: tenant.id, action: "DATA_DELETED", targetType: "Customer", targetId: c.id, metadata: { stage: "anonymised" } });
      } catch (err) {
        logger.error("retention.customer_anonymisation_failed", { customerId: c.id, error: err instanceof Error ? err.name : "unknown" });
      }
    }

    // 3. Documents past their own retention window.
    await prisma.document.updateMany({
      where: { tenantId: tenant.id, deletedAt: null, uploadedAt: { lt: documentCutoff } },
      data: { deletedAt: now },
    });

    // 4. E-mail records and old audit entries. After 90 days an e-mail record
    // is done whatever its status (retries end within about an hour).
    await prisma.emailEvent.deleteMany({ where: { tenantId: tenant.id, createdAt: { lt: emailCutoff } } });
    await prisma.auditLog.deleteMany({ where: { tenantId: tenant.id, createdAt: { lt: auditCutoff } } });
  }

  // Audit entries without a tenant (no tenant setting applies).
  const platformAuditCutoff = new Date(now.getTime() - PLATFORM_AUDIT_RETENTION_DAYS * 86_400_000);
  await prisma.auditLog.deleteMany({ where: { tenantId: null, createdAt: { lt: platformAuditCutoff } } });

  // Expired privacy exports: the file (a person's full data) is removed from storage.
  const exports = await prisma.dataExport.findMany({
    where: { expiresAt: { lt: now }, storageKey: { not: null } },
    select: { id: true, storageKey: true },
    take: BATCH,
  });
  for (const e of exports) {
    try {
      await getStorageProvider().deleteObject(e.storageKey!);
      await prisma.dataExport.update({ where: { id: e.id }, data: { storageKey: null, status: "EXPIRED" } });
    } catch (err) {
      logger.error("retention.export_removal_failed", { dataExportId: e.id, error: err instanceof Error ? err.name : "unknown" });
    }
  }

  // Deleted user accounts (not tenant-bound): anonymised after the grace
  // period. Sessions and one-time tokens are removed, memberships disabled.
  // Deliberately across all tenants: an account is one person in every
  // tenant it belongs to. The insurer's customer record stays the insurer's
  // (its own deletion path above); only the link to the login is cut.
  const users = await prisma.user.findMany({
    where: { deletedAt: { not: null, lt: hardDeleteCutoff }, NOT: { email: { endsWith: ANONYMISED_EMAIL_SUFFIX } } },
    select: { id: true },
    orderBy: { deletedAt: "asc" },
    take: BATCH,
  });
  let usersAnonymised = 0;
  for (const u of users) {
    try {
      await anonymiseUser(u.id);
      usersAnonymised++;
    } catch (err) {
      // One failing account must not hold up the others.
      logger.error("retention.user_anonymisation_failed", { userId: u.id, error: err instanceof Error ? err.name : "unknown" });
    }
  }

  logger.info("Retention cleanup completed", { tenants: tenants.length, usersAnonymised });
}

/**
 * A policy of a customer about to be removed that a claim of another person
 * refers to (same policy number, e.g. a household) moves to that person
 * instead of disappearing from their claim.
 */
async function handOverSharedPolicies(tenantId: string, customerId: string): Promise<void> {
  const shared = await prisma.policy.findMany({
    where: { tenantId, customerId, claims: { some: { customerId: { not: customerId } } } },
    select: { id: true, claims: { where: { customerId: { not: customerId } }, select: { customerId: true }, orderBy: { createdAt: "desc" }, take: 1 } },
  });
  for (const p of shared) {
    await prisma.policy.updateMany({ where: { tenantId, id: p.id }, data: { customerId: p.claims[0].customerId } });
  }
}

async function anonymiseUser(userId: string): Promise<void> {
  await prisma.$transaction([
    prisma.session.deleteMany({ where: { userId } }),
    prisma.emailVerificationToken.deleteMany({ where: { userId } }),
    prisma.passwordResetToken.deleteMany({ where: { userId } }),
    prisma.membership.updateMany({ where: { userId }, data: { status: "DISABLED", inviteTokenHash: null, inviteExpiresAt: null } }),
    prisma.customer.updateMany({ where: { userId }, data: { userId: null } }),
    prisma.user.update({
      where: { id: userId },
      data: {
        email: anonymisedEmail(userId),
        firstName: null,
        lastName: null,
        passwordHash: "anonymised-no-login",
        mfaEnabled: false,
        mfaSecretEncrypted: null,
        mfaRecoveryCodesHashed: [],
      },
    }),
  ]);
  await recordAuditLog({ action: "DATA_DELETED", targetType: "User", targetId: userId, metadata: { stage: "anonymised" } });
}
