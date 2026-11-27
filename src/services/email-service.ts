import { prisma } from "@/lib/prisma";
import { maskEmail, maskEmailsInText } from "@/lib/privacy";
import { config, isProduction } from "@/lib/config";
import { logger } from "@/lib/logger";
import { getEmailProvider, isEmailConfigured } from "@/emails";
import { buildClaimNotificationEmail } from "@/emails/templates/claim-notification";
import { buildClaimantRequestEmail } from "@/emails/templates/claimant-request";
import { openSecret } from "@/security/secret-box";
import { buildTestEmailMessage } from "@/emails/templates/auth";
import { recordAuditLog } from "@/services/audit-service";
import { emailSendQueue } from "@/jobs/queue";

/**
 * Determines the notification recipient for a new claim (spec §14, §58,
 * §112, §184-185). Production ALWAYS uses the tenant's configured
 * claimsEmail — the personal TEST_RECIPIENT address is only ever used in
 * development/staging and is never hardcoded into business logic.
 */
export function resolveClaimNotificationRecipient(tenantClaimsEmail: string | null): string | null {
  if (isProduction) return tenantClaimsEmail;
  return config.TEST_RECIPIENT || tenantClaimsEmail || null;
}

export async function enqueueClaimNotificationEmail(tenantId: string, claimId: string): Promise<void> {
  const [tenant, claim] = await Promise.all([
    prisma.tenant.findUniqueOrThrow({ where: { id: tenantId } }),
    prisma.claim.findUniqueOrThrow({ where: { id: claimId }, include: { customer: true } }),
  ]);

  const to = resolveClaimNotificationRecipient(tenant.claimsEmail);
  if (!to) {
    logger.warn("No claim notification recipient configured", { tenantId });
    await prisma.claim.update({ where: { id: claimId }, data: { emailStatus: "FAILED" } });
    return;
  }

  const idempotencyKey = `claim-notification:${claimId}`;
  const event = await prisma.emailEvent.upsert({
    where: { idempotencyKey },
    create: {
      tenantId,
      claimId,
      to,
      subject: `Neue Schadenmeldung ${claim.claimNumber}`,
      template: "claim-notification",
      idempotencyKey,
    },
    update: {},
  });

  await emailSendQueue.add("send", { emailEventId: event.id });
}

/** Consumed by the background worker (spec §15, §48). Idempotent: a SENT event is a no-op. */
export async function processEmailSendJob(emailEventId: string): Promise<void> {
  const event = await prisma.emailEvent.findUnique({ where: { id: emailEventId } });
  if (!event) return;
  if (event.status === "SENT") return;

  await prisma.emailEvent.update({ where: { id: event.id }, data: { status: "PROCESSING", attempts: { increment: 1 } } });

  try {
    const message = await renderEmailForEvent(event.template, event.claimId, event.to, event.idempotencyKey, event.tenantId);
    await getEmailProvider().send(message);

    await prisma.emailEvent.update({ where: { id: event.id }, data: { status: "SENT", sentAt: new Date() } });
    // The link token now exists only in the claimant's mailbox.
    const requestId = claimantRequestIdOf(event.idempotencyKey);
    if (requestId && event.tenantId) await prisma.claimantRequest.updateMany({ where: { id: requestId, tenantId: event.tenantId }, data: { sealedToken: null } });
    // emailStatus on the claim tracks the insurer's new-claim notification only.
    if (event.claimId && event.tenantId && event.template === "claim-notification") {
      // updateMany: tenant-scoped, and a claim deleted meanwhile is no error.
      await prisma.claim.updateMany({ where: { id: event.claimId, tenantId: event.tenantId }, data: { emailStatus: "SENT" } });
    }
    await recordAuditLog({
      tenantId: event.tenantId,
      action: "EMAIL_SENT",
      targetType: "EmailEvent",
      targetId: event.id,
      metadata: { template: event.template, to: maskEmail(event.to) },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (err instanceof EmailNotSendableError) {
      // Deliberately stopped (e.g. the link was revoked): record once, no retry.
      await prisma.emailEvent.update({ where: { id: event.id }, data: { status: "CANCELLED", lastError: message } });
      return;
    }
    await prisma.emailEvent.update({
      where: { id: event.id },
      data: { status: "RETRYING", lastError: maskEmailsInText(message).slice(0, 500) },
    });
    await recordAuditLog({
      tenantId: event.tenantId,
      action: "EMAIL_FAILED",
      targetType: "EmailEvent",
      targetId: event.id,
      result: "FAILURE",
      metadata: { template: event.template, error: maskEmailsInText(message).slice(0, 500) },
    });
    // Claim is never lost because email failed (spec §185) — only the
    // notification status reflects the failure. The BullMQ job itself will
    // retry with exponential backoff; final exhaustion marks the claim.
    if (event.claimId && event.tenantId && event.template === "claim-notification") {
      // updateMany: tenant-scoped, and a claim deleted meanwhile is no error.
      await prisma.claim.updateMany({ where: { id: event.claimId, tenantId: event.tenantId }, data: { emailStatus: "FAILED" } });
    }
    // Let BullMQ retry, with the masked text: the worker logs the message and
    // the queue keeps it as the job's failure reason (SMTP replies name the recipient).
    throw new EmailSendError(maskEmailsInText(message).slice(0, 500));
  }
}

/** The e-mail must not go out any more (its link was revoked). Not retried. */
class EmailNotSendableError extends Error {}

/** Sending failed; the message has every e-mail address masked. */
export class EmailSendError extends Error {
  name = "EmailSendError";
}

function claimantRequestIdOf(idempotencyKey: string): string | null {
  return idempotencyKey.startsWith("claimant-request:") ? idempotencyKey.slice("claimant-request:".length) : null;
}

async function renderEmailForEvent(template: string, claimId: string | null, to: string, idempotencyKey: string, tenantId: string | null) {
  if (template === "claimant-request") {
    const requestId = claimantRequestIdOf(idempotencyKey);
    const request =
      requestId && tenantId
        ? await prisma.claimantRequest.findFirst({ where: { id: requestId, tenantId }, include: { claim: { include: { tenant: true } } } })
        : null;
    const token = request?.sealedToken && !request.revokedAt ? openSecret("claimant-link", request.sealedToken) : null;
    const question = request?.messageId ? await prisma.message.findFirst({ where: { id: request.messageId, tenantId: request.tenantId } }) : null;
    if (!request || !token || !question) throw new EmailNotSendableError("Claimant request was revoked before the e-mail was sent.");
    const message = buildClaimantRequestEmail({
      insurerName: request.claim.tenant.name,
      claimNumber: request.claim.claimNumber,
      question: question.body,
      link: `${config.APP_URL}/rueckfrage/${token}`,
      expiresAt: request.expiresAt,
    });
    return { ...message, to };
  }
  if (template === "claim-notification" && claimId) {
    const claim = await prisma.claim.findUniqueOrThrow({
      where: { id: claimId },
      include: { customer: true, documents: { where: { deletedAt: null } } },
    });
    const message = buildClaimNotificationEmail({
      claimNumber: claim.claimNumber,
      claimId: claim.id,
      customerName: `${claim.customer.firstName} ${claim.customer.lastName}`,
      customerEmail: claim.customer.email,
      customerPhone: claim.customer.phone,
      claimType: claim.claimType,
      amountFormatted: claim.amountCents != null ? formatAmount(claim.amountCents, claim.currency) : null,
      description: claim.description,
      documentCount: claim.documents.length,
      aiStatus: claim.aiStatus,
      createdAt: claim.createdAt,
    });
    return { ...message, to };
  }
  throw new Error(`Unknown email template: ${template}`);
}

function formatAmount(cents: number, currency: string): string {
  return new Intl.NumberFormat("de-CH", { style: "currency", currency }).format(cents / 100);
}

export async function retryClaimNotificationEmail(tenantId: string, claimId: string): Promise<void> {
  const idempotencyKey = `claim-notification:${claimId}`;
  const event = await prisma.emailEvent.findUnique({ where: { idempotencyKey } });
  if (!event || event.tenantId !== tenantId) throw new Error("Email event not found for this claim.");
  await prisma.emailEvent.update({ where: { id: event.id }, data: { status: "PENDING" } });
  await emailSendQueue.add("send", { emailEventId: event.id });
}

export async function sendTestEmail(to: string): Promise<{ sent: boolean; configured: boolean }> {
  const configured = isEmailConfigured();
  await getEmailProvider().send(buildTestEmailMessage(to));
  return { sent: true, configured };
}
