/**
 * Mutation tests for ClaimAI's security functions.
 *
 * Each mutation removes or weakens one protection (tenant filter, role check,
 * policyholder allow-list, session expiry, MFA single use, SSRF block, …),
 * runs the tests that are meant to guard it, and expects them to FAIL. A
 * mutation the tests do not notice ("survived") means the protection could
 * be lost without anyone seeing it: the script then exits with code 1.
 *
 * The source file is always restored, also on Ctrl-C. Every mutation must
 * match its code exactly once; if the code has changed, the script stops and
 * says which mutation needs updating, instead of silently skipping it.
 *
 * Run: npm run test:mutation            (all)
 *      npm run test:mutation -- S1 S15  (by id prefix)
 * Needs the test database and Redis (same as `npm test`). Synthetic data only.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";

interface Mutation {
  id: string;
  protects: string;
  file: string;
  find: string;
  replace: string;
  tests: string[];
}

export const MUTATIONS: Mutation[] = [
  {
    id: "I1-invoice-dup-tenant",
    protects: "Duplicate invoices are looked up only within the tenant",
    file: "src/jobs/handlers/claim-analyze.ts",
    find: `where: { tenantId: claim.tenantId, key: { in: keys }, claimId: { not: claim.id }, claim: { deletedAt: null }, document: { deletedAt: null } },`,
    replace: `where: { key: { in: keys }, claimId: { not: claim.id }, claim: { deletedAt: null }, document: { deletedAt: null } },`,
    tests: ["src/jobs/handlers/invoice-duplicates.integration.test.ts"],
  },
  {
    id: "I2-invoice-dup-deleted",
    protects: "Invoices of deleted claims are not matched",
    file: "src/jobs/handlers/claim-analyze.ts",
    find: `where: { tenantId: claim.tenantId, key: { in: keys }, claimId: { not: claim.id }, claim: { deletedAt: null }, document: { deletedAt: null } },`,
    replace: `where: { tenantId: claim.tenantId, key: { in: keys }, claimId: { not: claim.id } },`,
    tests: ["src/jobs/handlers/invoice-duplicates.integration.test.ts"],
  },
  {
    id: "I3-invoice-dup-self",
    protects: "A claim never matches its own invoice on re-analysis",
    file: "src/jobs/handlers/claim-analyze.ts",
    find: `where: { tenantId: claim.tenantId, key: { in: keys }, claimId: { not: claim.id }, claim: { deletedAt: null }, document: { deletedAt: null } },`,
    replace: `where: { tenantId: claim.tenantId, key: { in: keys }, claim: { deletedAt: null }, document: { deletedAt: null } },`,
    tests: ["src/jobs/handlers/invoice-duplicates.integration.test.ts"],
  },
  {
    id: "R1-finding-review-tenant",
    protects: "A finding can be reviewed only within the caller's tenant",
    file: "src/services/finding-review-service.ts",
    find: `where: { id: runId, claimId, tenantId, claim: { deletedAt: null } }`,
    replace: `where: { id: runId, claimId, claim: { deletedAt: null } }`,
    tests: ["src/services/finding-review.integration.test.ts"],
  },
  {
    id: "R2-finding-review-deleted",
    protects: "Findings of a deleted claim cannot be reviewed",
    file: "src/services/finding-review-service.ts",
    find: `where: { id: runId, claimId, tenantId, claim: { deletedAt: null } }`,
    replace: `where: { id: runId, claimId, tenantId }`,
    tests: ["src/services/finding-review.integration.test.ts"],
  },
  {
    id: "R3-finding-review-reason",
    protects: "Dismissing a finding needs a reason",
    file: "src/services/finding-review-service.ts",
    find: `if (input.decision === "DISMISSED" && !reason) {`,
    replace: `if (false) {`,
    tests: ["src/services/finding-review.integration.test.ts"],
  },
  {
    id: "Q1-review-stats-tenant",
    protects: "Review statistics and dismissal reasons stay within the tenant",
    file: "src/services/finding-review-stats.ts",
    find: `const where = { tenantId, updatedAt: { gte: since }, claim: { deletedAt: null } };`,
    replace: `const where = { updatedAt: { gte: since }, claim: { deletedAt: null } };`,
    tests: ["src/services/finding-review-stats.integration.test.ts"],
  },
  {
    id: "Q2-review-stats-deleted",
    protects: "Review statistics leave out deleted claims",
    file: "src/services/finding-review-stats.ts",
    find: `const where = { tenantId, updatedAt: { gte: since }, claim: { deletedAt: null } };`,
    replace: `const where = { tenantId, updatedAt: { gte: since } };`,
    tests: ["src/services/finding-review-stats.integration.test.ts"],
  },
  {
    id: "D18-finding-review-reason-removed",
    protects: "Reasons for dismissing a finding are removed with the claim",
    file: "src/jobs/handlers/retention-cleanup.ts",
    find: `const AI_RUN_ACTIONS_WITH_REASON = ["AI_DECISION_OVERRIDDEN", "AI_FINDING_REVIEWED"];`,
    replace: `const AI_RUN_ACTIONS_WITH_REASON = ["AI_DECISION_OVERRIDDEN"];`,
    tests: ["src/jobs/handlers/retention-cleanup.integration.test.ts"],
  },
  {
    id: "T1-tenant-memberships",
    protects: "Only active memberships give access to a tenant",
    file: "src/server/tenant-context.ts",
    find: `where: { userId: session.userId, status: "ACTIVE" },`,
    replace: `where: { userId: session.userId },`,
    tests: ["src/server/tenant-context.integration.test.ts"],
  },
  {
    id: "T2-tenant-suspended",
    protects: "A suspended tenant is refused",
    file: "src/server/tenant-context.ts",
    find: `if (active.tenant.status !== "ACTIVE") {`,
    replace: `if (false) {`,
    tests: ["src/server/tenant-context.integration.test.ts"],
  },
  {
    id: "T3-require-role",
    protects: "requireRole refuses roles that are not listed",
    file: "src/server/tenant-context.ts",
    find: `if (!allowed.includes(ctx.membership.role)) {`,
    replace: `if (false) {`,
    tests: ["src/server/tenant-context.integration.test.ts"],
  },
  {
    id: "T4-own-claim-only",
    protects: "A policyholder opens only their own claim",
    file: "src/server/claim-authz.ts",
    find: `if (claim.customer.userId !== ctx.session.userId) {`,
    replace: `if (false) {`,
    tests: ["src/server/claim-authz.test.ts"],
  },
  {
    id: "S1-privacy-tenant",
    protects: "Privacy deletion stays inside the caller's tenant",
    file: "src/services/privacy-service.ts",
    find: `? await prisma.claim.findFirst({ where: { id: targetId, tenantId, deletedAt: null }, select: { id: true } })`,
    replace: `? await prisma.claim.findFirst({ where: { id: targetId, deletedAt: null }, select: { id: true } })`,
    tests: ["src/services/privacy-service.integration.test.ts", "src/services/security-hardening.integration.test.ts"],
  },
  {
    id: "S2-customer-list-allowlist",
    protects: "A policyholder's claim list hides the approved amount until decided",
    file: "src/services/claim-service.ts",
    find: `    currency: claim.currency,\n    approvedAmountCents: decided ? claim.approvedAmountCents : null,\n    createdAt: claim.createdAt,\n  };`,
    replace: `    currency: claim.currency,\n    approvedAmountCents: claim.approvedAmountCents,\n    createdAt: claim.createdAt,\n  };`,
    tests: ["src/services/security-hardening.integration.test.ts"],
  },
  {
    id: "S2-customer-detail-staff",
    protects: "A policyholder's claim view never names the assigned staff member",
    file: "src/services/claim-service.ts",
    find: `    assignedAgent: null,`,
    replace: `    assignedAgent: (claim as { assignedAgent?: unknown }).assignedAgent ?? null,`,
    tests: ["src/services/security-hardening.integration.test.ts"],
  },
  {
    id: "S4-trusted-proxy-hop",
    protects: "The client IP comes from the trusted proxy hop, not the client-controlled first entry",
    file: "src/security/rate-limit.ts",
    find: `const ip = hops[Math.max(0, hops.length - trustedHops)];`,
    replace: `const ip = hops[0];`,
    tests: ["src/security/rate-limit.test.ts"],
  },
  {
    id: "S7-idle-timeout",
    protects: "Idle sessions end",
    file: "src/security/session.ts",
    find: `if (idleMs > config.SESSION_IDLE_MINUTES * 60_000) return null;`,
    replace: ``,
    tests: ["src/security/session.integration.test.ts"],
  },
  {
    id: "S7-revoked-session",
    protects: "Revoked sessions end",
    file: "src/security/session.ts",
    find: `if (session.revokedAt) return null;`,
    replace: ``,
    tests: ["src/security/session.integration.test.ts"],
  },
  {
    id: "S7-deleted-account",
    protects: "Sessions of a deleted account end",
    file: "src/security/session.ts",
    find: `if (session.user.deletedAt) return null;`,
    replace: ``,
    tests: ["src/security/session.integration.test.ts"],
  },
  {
    id: "S8-last-admin",
    protects: "The last active admin cannot be deactivated",
    file: "src/services/tenant-service.ts",
    find: `throw new RoleChangeRefusedError("Der Mandant braucht mindestens einen aktiven Admin.");`,
    replace: ``,
    tests: ["src/services/claimant-and-members.integration.test.ts"],
  },
  {
    id: "S8-last-admin-demotion",
    protects: "The last active admin cannot be demoted",
    file: "src/services/tenant-service.ts",
    find: `throw new RoleChangeRefusedError("Der Mandant braucht mindestens einen aktiven Admin. Ernennen Sie zuerst eine weitere Person zum Admin.");`,
    replace: ``,
    tests: ["src/services/security-hardening.integration.test.ts"],
  },
  {
    id: "S9-totp-single-use",
    protects: "A TOTP code works only once",
    file: "src/services/auth-service.ts",
    find: "if (delta !== null) return consumeOnce(`totp:${user.id}:${code.trim()}`, 120);",
    replace: `if (delta !== null) return true;`,
    tests: ["src/services/security-hardening.integration.test.ts"],
  },
  {
    id: "S11-reset-links",
    protects: "Using a reset link invalidates the account's other open links",
    file: "src/services/auth-service.ts",
    find: `prisma.passwordResetToken.updateMany({ where: { userId: record.userId, usedAt: null }, data: { usedAt: new Date() } }),`,
    replace: `prisma.passwordResetToken.updateMany({ where: { id: record.id }, data: { usedAt: new Date() } }),`,
    tests: ["src/services/security-hardening.integration.test.ts"],
  },
  {
    id: "S13-ssrf-mapped-ipv6",
    protects: "IPv4-mapped IPv6 addresses of internal hosts are blocked",
    file: "src/security/ssrf-guard.ts",
    find: `if (zeros(0, 5) && g[5] === 0xffff) return isBlockedIpv4(v4From(g[6], g[7]));`,
    replace: `if (zeros(0, 5) && g[5] === 0xffff) return false;`,
    tests: ["src/security/ssrf-guard.test.ts"],
  },
  {
    id: "S14-clamav-fail-closed",
    protects: "An unclear ClamAV answer keeps the file out",
    file: "src/security/malware-scan.ts",
    find: `  if (/^[^:]*: OK$/.test(line)) return "CLEAN";\n  return "REJECTED";`,
    replace: `  if (/^[^:]*: OK$/.test(line)) return "CLEAN";\n  return "CLEAN";`,
    tests: ["src/security/malware-scan.clamav.test.ts"],
  },
  {
    id: "S15-last-admin-self-delete",
    protects: "The last active admin cannot delete their own account",
    file: "src/services/privacy-service.ts",
    find: `if (targetType === "ACCOUNT") await assertNotLastAdmin(tx, targetId);`,
    replace: ``,
    tests: ["src/services/privacy-service.integration.test.ts"],
  },
  {
    id: "F2-sessions-other-tenants",
    protects: "Deactivation in one tenant does not log a person out of another",
    file: "src/services/tenant-service.ts",
    find: `if (otherTenants === 0) {`,
    replace: `if (otherTenants >= 0) {`,
    tests: ["src/services/claimant-and-members.integration.test.ts"],
  },
  {
    id: "F2-cancelled-invitation",
    protects: "A cancelled, never-accepted invitation is not reactivated",
    file: "src/services/tenant-service.ts",
    find: `if (active && current.invitedAt && !current.acceptedAt) {`,
    replace: `if (false) {`,
    tests: ["src/services/claimant-and-members.integration.test.ts"],
  },
  {
    id: "F1-claimant-link-expiry",
    protects: "Expired or revoked claimant links stop working",
    file: "src/services/claimant-request-service.ts",
    find: `if (!request || request.revokedAt || request.expiresAt < new Date()) return null;`,
    replace: `if (!request) return null;`,
    tests: ["src/services/claimant-and-members.integration.test.ts"],
  },
  {
    id: "F1-revoked-email",
    protects: "A revoked claimant request is not e-mailed",
    file: "src/services/email-service.ts",
    find: `const token = request?.sealedToken && !request.revokedAt ? openSecret("claimant-link", request.sealedToken) : null;`,
    replace: `const token = request?.sealedToken ? openSecret("claimant-link", request.sealedToken) : null;`,
    tests: ["src/services/claimant-and-members.integration.test.ts"],
  },
  {
    id: "F3-api-key-revoked",
    protects: "Revoked API keys and keys of suspended tenants are refused",
    file: "src/services/api-key-service.ts",
    find: `if (!key || key.revokedAt || key.tenant.status !== "ACTIVE") return null;`,
    replace: `if (!key) return null;`,
    tests: ["src/server/api-key-auth.integration.test.ts"],
  },
  {
    id: "F3-api-key-expiry",
    protects: "Expired API keys are refused",
    file: "src/services/api-key-service.ts",
    find: `if (key.expiresAt && key.expiresAt.getTime() <= Date.now()) return null;`,
    replace: ``,
    tests: ["src/server/api-key-auth.integration.test.ts"],
  },
  {
    id: "F4-scan-gate",
    protects: "Documents open only after the malware scan released them",
    file: "src/services/document-service.ts",
    find: `if (document.scanStatus !== "CLEAN") {`,
    replace: `if (false) {`,
    tests: ["src/services/document-access.integration.test.ts"],
  },
  {
    id: "W1-webhook-delete-tenant",
    protects: "A tenant can delete only its own webhooks",
    file: "src/services/webhook-service.ts",
    find: `const deleted = await prisma.webhook.deleteMany({ where: { id: webhookId, tenantId } });`,
    replace: `const deleted = await prisma.webhook.deleteMany({ where: { id: webhookId } });`,
    tests: ["src/services/tenant-admin-services.integration.test.ts"],
  },
  {
    id: "W2-webhook-lookup-tenant",
    protects: "Deliveries and test events only for the tenant's own webhooks",
    file: "src/services/webhook-service.ts",
    find: `return prisma.webhook.findFirst({ where: { id: webhookId, tenantId } });`,
    replace: `return prisma.webhook.findFirst({ where: { id: webhookId } });`,
    tests: ["src/services/tenant-admin-services.integration.test.ts"],
  },
  {
    id: "M1-internal-notes-hidden",
    protects: "Internal notes never reach the policyholder",
    file: "src/services/message-service.ts",
    find: `return prisma.message.findMany({ where: { tenantId, claimId, visibility: "CUSTOMER" }, orderBy: { createdAt: "asc" } });`,
    replace: `return prisma.message.findMany({ where: { tenantId, claimId }, orderBy: { createdAt: "asc" } });`,
    tests: ["src/services/tenant-admin-services.integration.test.ts"],
  },
  {
    id: "M2-customer-no-internal",
    protects: "A policyholder cannot write an internal note",
    file: "src/services/message-service.ts",
    find: `if (authorType === "CUSTOMER" && input.visibility === "INTERNAL") {`,
    replace: `if (false) {`,
    tests: ["src/services/tenant-admin-services.integration.test.ts"],
  },
  {
    id: "R1-rule-tenant",
    protects: "A tenant can change only its own rules",
    file: "src/services/rules-service.ts",
    find: `const current = await prisma.rule.findFirstOrThrow({ where: { id: ruleId, tenantId } });`,
    replace: `const current = await prisma.rule.findFirstOrThrow({ where: { id: ruleId } });`,
    tests: ["src/services/tenant-admin-services.integration.test.ts"],
  },
  {
    id: "D1-claim-removal",
    protects: "Claims deleted longer than the grace period are removed for good",
    file: "src/jobs/handlers/retention-cleanup.ts",
    find: `prisma.claim.deleteMany({ where: { tenantId: tenant.id, id: claim.id } }),`,
    replace: `prisma.claim.count({ where: { tenantId: tenant.id, id: claim.id } }),`,
    tests: ["src/jobs/handlers/retention-cleanup.integration.test.ts"],
  },
  {
    id: "D2-customer-anonymised",
    protects: "A deleted customer still referenced by claims is anonymised",
    file: "src/jobs/handlers/retention-cleanup.ts",
    find: `data: { firstName: "Gelöscht", lastName: "", email: anonymisedEmail(c.id), phone: null, addressLine: null, city: null, postalCode: null, country: null, userId: null },`,
    replace: `data: { email: anonymisedEmail(c.id) },`,
    tests: ["src/jobs/handlers/retention-cleanup.integration.test.ts"],
  },
  {
    id: "D3-account-anonymised",
    protects: "A deleted account loses its name after the grace period",
    file: "src/jobs/handlers/retention-cleanup.ts",
    find: `        firstName: null,\n        lastName: null,\n`,
    replace: ``,
    tests: ["src/jobs/handlers/retention-cleanup.integration.test.ts"],
  },
  {
    id: "D4-email-records-expire",
    protects: "Finished e-mail records (recipient addresses) expire",
    file: "src/jobs/handlers/retention-cleanup.ts",
    find: `await prisma.emailEvent.deleteMany({ where: { tenantId: tenant.id, createdAt: { lt: emailCutoff } } });`,
    replace: ``,
    tests: ["src/jobs/handlers/retention-cleanup.integration.test.ts"],
  },
  {
    id: "D5-customer-open-claims",
    protects: "A person's data stays while one of their claims is still being handled",
    file: "src/services/privacy-service.ts",
    find: `    if (open > 0) {`,
    replace: `    if (false) {`,
    tests: ["src/jobs/handlers/retention-cleanup.integration.test.ts"],
  },
  {
    id: "D6-portal-login-ends",
    protects: "Deleting a person also deletes their portal account (unless used for another insurer)",
    file: "src/services/privacy-service.ts",
    find: `if (inUse === 0) await tx.user.updateMany(`,
    replace: `if (false) await tx.user.updateMany(`,
    tests: ["src/jobs/handlers/retention-cleanup.integration.test.ts"],
  },
  {
    id: "D7-export-files-expire",
    protects: "Expired privacy export files are removed from storage",
    file: "src/jobs/handlers/retention-cleanup.ts",
    find: `      await getStorageProvider().deleteObject(e.storageKey!);`,
    replace: ``,
    tests: ["src/jobs/handlers/retention-cleanup.integration.test.ts"],
  },
  {
    id: "D8-retention-floor",
    protects: "Retention periods never go below the floor, also for values stored earlier",
    file: "src/domain/retention.ts",
    find: `return Math.max(MIN_RETENTION_DAYS, configured ?? fallback);`,
    replace: `return configured ?? fallback;`,
    tests: ["src/services/retention-settings.test.ts", "src/jobs/handlers/retention-cleanup.integration.test.ts"],
  },
  {
    id: "D9-claim-delete-recheck",
    protects: "A claim reopened after the deletion check is not deleted",
    file: "src/services/privacy-service.ts",
    find: `if (count === 0) throw new PrivacyRequestRefusedError(`,
    replace: `if (count < 0) throw new PrivacyRequestRefusedError(`,
    tests: ["src/jobs/handlers/retention-cleanup.integration.test.ts"],
  },
  {
    id: "D10-customer-delete-recheck",
    protects: "A person whose claim was filed after the deletion check is not deleted",
    file: "src/services/privacy-service.ts",
    find: `if (open > 0) throw new PrivacyRequestRefusedError(`,
    replace: `if (open < 0) throw new PrivacyRequestRefusedError(`,
    tests: ["src/jobs/handlers/retention-cleanup.integration.test.ts"],
  },
  {
    id: "D11-staff-role-untouched",
    protects: "Deleting a person ends only their customer login, not a staff role of the same account",
    file: "src/services/privacy-service.ts",
    find: `role: "CUSTOMER" }, data: { status: "DISABLED" } });`,
    replace: `}, data: { status: "DISABLED" } });`,
    tests: ["src/jobs/handlers/retention-cleanup.integration.test.ts"],
  },
  {
    id: "D12-policy-handover",
    protects: "A policy another person's claim refers to survives the removal of its owner",
    file: "src/jobs/handlers/retention-cleanup.ts",
    find: `await prisma.policy.updateMany({ where: { tenantId, id: p.id }, data: { customerId: p.claims[0].customerId } });`,
    replace: ``,
    tests: ["src/jobs/handlers/retention-cleanup.integration.test.ts"],
  },
  {
    id: "D13-audit-reason-removed",
    protects: "Free-text reasons in audit entries go with the removed claim",
    file: "src/jobs/handlers/retention-cleanup.ts",
    find: `.filter(([key]) => !FREE_TEXT_KEYS.includes(key))`,
    replace: ``,
    tests: ["src/jobs/handlers/retention-cleanup.integration.test.ts"],
  },
  {
    id: "D14-platform-audit-expiry",
    protects: "Audit entries without a tenant (failed logins with IP) expire",
    file: "src/jobs/handlers/retention-cleanup.ts",
    find: `await prisma.auditLog.deleteMany({ where: { tenantId: null, createdAt: { lt: platformAuditCutoff } } });`,
    replace: `void platformAuditCutoff;`,
    tests: ["src/jobs/handlers/retention-cleanup.integration.test.ts"],
  },
  {
    id: "D15-placeholder-unguessable",
    protects: "Placeholder addresses of anonymised records cannot be registered in advance",
    file: "src/lib/privacy.ts",
    find: `-\${randomBytes(6).toString("hex")}`,
    replace: ``,
    tests: ["src/lib/privacy.test.ts"],
  },
  {
    id: "D16-masked-job-error",
    protects: "A failed send hands the queue (and the worker log) a masked error",
    file: "src/services/email-service.ts",
    find: `throw new EmailSendError(maskEmailsInText(message).slice(0, 500));`,
    replace: `throw err;`,
    tests: ["src/services/email-masking.integration.test.ts"],
  },
  {
    id: "D17-file-kind-allow-list",
    protects: "Logs name only known file types, never the rest of a file name",
    file: "src/lib/privacy.ts",
    find: `return KNOWN_FILE_KINDS.has(ext) ? ext : "other";`,
    replace: `return ext;`,
    tests: ["src/lib/privacy.test.ts"],
  },
  {
    id: "AD1-decision-tenant",
    protects: "A decision on an AI analysis reaches only the caller's tenant",
    file: "src/services/ai-decision-service.ts",
    find: `const run = await prisma.aIRun.findFirst({ where: { id: runId, claimId, tenantId } });`,
    replace: `const run = await prisma.aIRun.findFirst({ where: { id: runId } });`,
    tests: ["src/services/ai-decision-service.integration.test.ts"],
  },
  {
    id: "AD2-decision-once",
    protects: "A recorded human decision on an AI analysis is not overwritten",
    file: "src/services/ai-decision-service.ts",
    find: `if (count === 0) throw new ApiError(409, "AI_DECISION_EXISTS"`,
    replace: `if (count < 0) throw new ApiError(409, "AI_DECISION_EXISTS"`,
    tests: ["src/services/ai-decision-service.integration.test.ts"],
  },
  {
    id: "DEMO1-never-in-production",
    protects: "The demo scenario refuses to run in production",
    file: "src/demo/scenario.ts",
    find: `if (env.APP_ENV === "production") return`,
    replace: `if (env.APP_ENV === "never") return`,
    tests: ["src/demo/scenario.integration.test.ts"],
  },
  {
    id: "DEMO2-foreign-account",
    protects: "The demo never gives a role to an account under a demo address it did not create",
    file: "src/demo/scenario.ts",
    find: `if (!user.emailVerifiedAt || elsewhere > 0 || user.globalRole !== "USER") {`,
    replace: `if (false) {`,
    tests: ["src/demo/scenario.integration.test.ts"],
  },
  {
    id: "W3-disabled-webhook",
    protects: "Nothing is sent to a webhook disabled after the event was queued",
    file: "src/jobs/handlers/webhook-deliver.ts",
    find: `if (!delivery.webhook.enabled) {`,
    replace: `if (false) {`,
    tests: ["src/services/webhook.integration.test.ts"],
  },
  {
    id: "W4-secret-not-returned",
    protects: "Creating a webhook returns the signing secret only separately, never in the webhook object",
    file: "src/services/webhook-service.ts",
    find: `const webhook = await prisma.webhook.create({ data: { tenantId, url, secret, events }, select: PUBLIC_WEBHOOK_FIELDS });`,
    replace: `const webhook = await prisma.webhook.create({ data: { tenantId, url, secret, events } });`,
    tests: ["src/services/webhook.integration.test.ts"],
  },
  {
    id: "W5-redeliver-tenant",
    protects: "Another tenant cannot resend a tenant's webhook delivery",
    file: "src/services/webhook-service.ts",
    find: `findFirst({ where: { id: deliveryId, webhookId, webhook: { tenantId } }, include:`,
    replace: `findFirst({ where: { id: deliveryId, webhookId }, include:`,
    tests: ["src/services/webhook.integration.test.ts", "src/services/tenant-admin-services.integration.test.ts"],
  },
  {
    id: "Q1-test-queues-only",
    protects: "Test cleanup removes only keys of a test queue prefix, never shared queues",
    file: "src/test/queue-isolation.ts",
    find: `if (!isTestQueuePrefix(prefix)) throw new Error(`,
    replace: `if (false) throw new Error(`,
    tests: ["src/services/webhook.integration.test.ts"],
  },
  {
    id: "X1-export-allow-list",
    protects: "A privacy export contains claims only in the allow-listed portal form",
    file: "src/jobs/handlers/export-generate.ts",
    find: `const claims = rows.map((row) => ({ ...customerClaimView(row as unknown as Parameters<typeof customerClaimView>[0]), deleted: row.deletedAt !== null }));`,
    replace: `const claims = rows.map((row) => ({ ...row, deleted: row.deletedAt !== null }));`,
    tests: ["src/jobs/handlers/export-generate.integration.test.ts"],
  },
  {
    id: "X2-export-tenant",
    protects: "A privacy export contains nothing another tenant holds",
    file: "src/jobs/handlers/export-generate.ts",
    find: `findFirst({ where: { userId: request.requestedById, tenantId: data.tenantId } })`,
    replace: `findFirst({ where: { userId: request.requestedById } })`,
    tests: ["src/jobs/handlers/export-generate.integration.test.ts"],
  },
  {
    id: "N1-claim-number-order",
    protects: "Claim numbers do not reveal the shared running number",
    file: "src/domain/claim-number.ts",
    find: `const value = seq < SPACE ? permuteSequence(seq, year) : seq;`,
    replace: `const value = seq;`,
    tests: ["src/domain/claim-number.test.ts", "src/services/claim-service.integration.test.ts"],
  },
  {
    id: "P7-https-app-url",
    protects: "Production refuses to start with an http APP_URL (claimant links carry a token)",
    file: "src/lib/config.ts",
    find: `if (!e.APP_URL.startsWith("https://")) problems.push("APP_URL must use https in production");`,
    replace: ``,
    tests: ["src/lib/config.test.ts"],
  },
  {
    id: "P7-trusted-proxy-hops",
    protects: "Production refuses TRUSTED_PROXY_HOPS=0 (client-chosen IP)",
    file: "src/lib/config.ts",
    find: `if (e.TRUSTED_PROXY_HOPS < 1) problems.push(`,
    replace: `if (false) problems.push(`,
    tests: ["src/lib/config.test.ts"],
  },
  {
    id: "S5-csrf-exemption",
    protects: "Only the payment provider's webhook path skips the CSRF check",
    file: "src/middleware.ts",
    find: `const isWebhook = pathname.startsWith("/api/webhooks/");`,
    replace: `const isWebhook = pathname.includes("/webhooks/");`,
    tests: ["src/middleware.test.ts"],
  },
];

let aborted = false;

/** True if the tests pass. Async, so a signal can stop the run between and during test runs. */
function runTests(tests: string[]): Promise<boolean> {
  return new Promise((resolve) => {
    const child = spawn("npx", ["vitest", "run", ...tests], { stdio: "ignore", env: process.env });
    child.on("error", () => {
      aborted = true; // could not run the tests at all: no verdict
      resolve(false);
    });
    child.on("exit", (code, signal) => {
      if (signal) aborted = true; // the test run was killed: no verdict
      resolve(code === 0);
    });
  });
}

async function main() {
  const filters = process.argv.slice(2);
  const selected = filters.length ? MUTATIONS.filter((m) => filters.some((f) => m.id.startsWith(f))) : MUTATIONS;
  if (selected.length === 0) {
    console.error(`No mutation matches ${filters.join(", ")}.`);
    process.exit(2);
  }

  // Refuse to start on files with local changes: a restore must give back
  // exactly what was there, and leftovers of an interrupted run show up here.
  const files = [...new Set(selected.map((m) => m.file))];
  const dirty = spawnSync("git", ["diff", "--quiet", "--", ...files]);
  if (dirty.status !== 0) {
    console.error(`Uncommitted changes in ${files.join(", ")}. Commit or restore them before running mutations.`);
    process.exit(2);
  }

  // Code drift check before touching anything.
  for (const m of selected) {
    const count = readFileSync(m.file, "utf-8").split(m.find).length - 1;
    if (count !== 1) {
      console.error(`${m.id}: expected the code to occur once in ${m.file}, found ${count}. Update the mutation.`);
      process.exit(2);
    }
  }

  // The unmutated code must pass first, or a "killed" result would mean nothing.
  const allTests = [...new Set(selected.flatMap((m) => m.tests))];
  if (!(await runTests(allTests))) {
    console.error("The tests fail without any mutation. Fix them first.");
    process.exit(2);
  }

  let current: { file: string; original: string } | null = null;
  const restore = () => {
    if (current) writeFileSync(current.file, current.original);
    current = null;
  };
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
    process.on(signal, () => {
      restore();
      process.exit(130);
    });
  }

  const survived: Mutation[] = [];
  for (const m of selected) {
    const original = readFileSync(m.file, "utf-8");
    current = { file: m.file, original };
    try {
      // A replacer function: "$&" and friends in m.replace are written as they are.
      writeFileSync(m.file, original.replace(m.find, () => m.replace));
      const passed = await runTests(m.tests);
      if (aborted) {
        console.error(`${m.id}: test run was interrupted; stopping without a verdict.`);
        process.exitCode = 130;
        return;
      }
      console.log(`${passed ? "SURVIVED" : "killed  "}  ${m.id.padEnd(30)} ${m.protects}`);
      if (passed) survived.push(m);
    } finally {
      restore();
    }
  }

  console.log(`\n${selected.length - survived.length} of ${selected.length} mutations detected by the tests.`);
  if (survived.length) {
    console.log(`Not detected: ${survived.map((m) => m.id).join(", ")}`);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(2);
});
