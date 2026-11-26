import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { config, isProduction } from "@/lib/config";
import { generateSecureToken, hashToken } from "@/security/password";
import { openSecret, sealSecret } from "@/security/secret-box";
import { recordAuditLog } from "@/services/audit-service";
import { notifyClaimStaff } from "@/services/notification-service";
import { changeClaimStatus } from "@/services/claim-service";
import { emailSendQueue } from "@/jobs/queue";
import { canRoleTransition } from "@/domain/claim-workflow";
import { ForbiddenError } from "@/server/tenant-context";
import type { Role } from "@prisma/client";

/**
 * Questions to the person who reported a claim ("Rückfragen").
 *
 * Claimants usually have no ClaimAI account, so a question only reaches them
 * by e-mail. Each question gets its own link with a random token (32 bytes)
 * that opens a small page where the claimant can answer and upload
 * documents. Only the token's hash is stored for look-up; the token itself
 * is kept sealed (AES-GCM) until the e-mail has been sent and is then erased.
 * The link expires after CLAIMANT_REQUEST_TTL_DAYS and stops working once
 * the claim is closed or the request revoked.
 *
 * The page shows the claim number, the type, the incident date and the
 * messages addressed to the claimant — nothing internal.
 */

export const CLAIMANT_REQUEST_TTL_DAYS = 14;

export const claimantRequestSchema = z.object({
  question: z.string().trim().min(5).max(3000),
  // Set the claim to "Info benötigt" when the role may do that from the current status.
  markNeedsInformation: z.boolean().default(true),
});

export class ClaimantRequestError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** Outside production, a configured test inbox receives claimant mail instead of the address on the claim. */
export function resolveClaimantRecipient(customerEmail: string): string {
  if (isProduction) return customerEmail;
  return config.TEST_RECIPIENT || customerEmail;
}

export function claimantLink(token: string): string {
  return `${config.APP_URL}/rueckfrage/${token}`;
}

export async function createClaimantRequest(
  tenantId: string,
  claimId: string,
  actor: { userId: string; role: Role },
  input: z.infer<typeof claimantRequestSchema>,
) {
  const claim = await prisma.claim.findFirst({ where: { id: claimId, tenantId, deletedAt: null }, include: { customer: true } });
  if (!claim) throw new ForbiddenError("Claim not found in this tenant.");
  if (["CLOSED", "ARCHIVED"].includes(claim.status)) {
    throw new ClaimantRequestError("CLAIM_CLOSED", "Zu einem abgeschlossenen Fall können keine Rückfragen gesendet werden.");
  }
  if (!claim.customer.email || claim.customer.deletedAt) {
    throw new ClaimantRequestError("NO_RECIPIENT", "Für diesen Fall ist keine E-Mail-Adresse der meldenden Person erfasst.");
  }

  const token = generateSecureToken(32);
  const expiresAt = new Date(Date.now() + CLAIMANT_REQUEST_TTL_DAYS * 86_400_000);

  const { request, message } = await prisma.$transaction(async (tx) => {
    const message = await tx.message.create({
      data: { tenantId, claimId, authorType: "AGENT", visibility: "CUSTOMER", authorUserId: actor.userId, body: input.question },
    });
    const request = await tx.claimantRequest.create({
      data: {
        tenantId,
        claimId,
        messageId: message.id,
        tokenHash: hashToken(token),
        sealedToken: sealSecret("claimant-link", token),
        expiresAt,
        createdById: actor.userId,
      },
    });
    return { request, message };
  });

  const idempotencyKey = `claimant-request:${request.id}`;
  const event = await prisma.emailEvent.create({
    data: {
      tenantId,
      claimId,
      to: resolveClaimantRecipient(claim.customer.email),
      subject: `Rückfrage zu Ihrer Schadenmeldung ${claim.claimNumber}`,
      template: "claimant-request",
      idempotencyKey,
    },
  });
  await emailSendQueue.add("send", { emailEventId: event.id });

  await recordAuditLog({
    tenantId,
    actorUserId: actor.userId,
    action: "CLAIMANT_REQUEST_SENT",
    targetType: "Claim",
    targetId: claimId,
    metadata: { claimantRequestId: request.id, messageId: message.id, expiresAt: expiresAt.toISOString() },
  });

  if (input.markNeedsInformation && claim.status !== "NEEDS_INFORMATION" && canRoleTransition(actor.role, claim.status, "NEEDS_INFORMATION")) {
    await changeClaimStatus(tenantId, claimId, "NEEDS_INFORMATION", actor, "Rückfrage an die meldende Person gesendet.").catch(() => undefined);
  }

  return { id: request.id, messageId: message.id, expiresAt };
}

export async function listClaimantRequests(tenantId: string, claimId: string) {
  return prisma.claimantRequest.findMany({
    where: { tenantId, claimId },
    select: { id: true, messageId: true, expiresAt: true, respondedAt: true, revokedAt: true, createdAt: true, sealedToken: true },
    orderBy: { createdAt: "desc" },
  }).then((rows) => rows.map(({ sealedToken, ...r }) => ({ ...r, emailPending: sealedToken !== null })));
}

export async function revokeClaimantRequest(tenantId: string, claimId: string, requestId: string, actorUserId: string) {
  const res = await prisma.claimantRequest.updateMany({
    where: { id: requestId, tenantId, claimId, revokedAt: null },
    data: { revokedAt: new Date(), sealedToken: null },
  });
  if (res.count > 0) {
    await recordAuditLog({ tenantId, actorUserId, action: "CLAIM_UPDATED", targetType: "ClaimantRequest", targetId: requestId, metadata: { claimId, revoked: true } });
  }
  return res.count > 0;
}

/** Raw token for the e-mail job; null once sent or revoked. */
export async function claimantTokenForEmail(requestId: string): Promise<string | null> {
  const request = await prisma.claimantRequest.findUnique({ where: { id: requestId } });
  if (!request?.sealedToken || request.revokedAt) return null;
  return openSecret("claimant-link", request.sealedToken);
}

/** Called once the e-mail is out: the token then exists only in the claimant's mailbox. */
export async function forgetClaimantToken(requestId: string) {
  await prisma.claimantRequest.update({ where: { id: requestId }, data: { sealedToken: null } });
}

/**
 * Resolves a link token to its request, or null when the link is unknown,
 * expired, revoked, or its claim is closed or deleted. Every refusal looks
 * the same to the caller.
 */
export async function resolveClaimantToken(token: string) {
  if (!/^[A-Za-z0-9_-]{20,128}$/.test(token)) return null;
  const request = await prisma.claimantRequest.findUnique({
    where: { tokenHash: hashToken(token) },
    include: { claim: { include: { tenant: { select: { name: true, status: true } } } } },
  });
  if (!request || request.revokedAt || request.expiresAt < new Date()) return null;
  const claim = request.claim;
  if (claim.deletedAt || ["CLOSED", "ARCHIVED"].includes(claim.status) || claim.tenant.status !== "ACTIVE") return null;
  return request;
}

/** What the claimant's page shows: claim basics and the messages addressed to them. */
export async function claimantPageData(token: string) {
  const request = await resolveClaimantToken(token);
  if (!request) return null;
  const messages = await prisma.message.findMany({
    where: { tenantId: request.tenantId, claimId: request.claimId, visibility: "CUSTOMER" },
    orderBy: { createdAt: "asc" },
    select: { id: true, authorType: true, body: true, createdAt: true },
  });
  return {
    insurerName: request.claim.tenant.name,
    claimNumber: request.claim.claimNumber,
    claimType: request.claim.claimType,
    incidentDate: request.claim.incidentDate,
    expiresAt: request.expiresAt,
    messages,
  };
}

export const claimantReplySchema = z.object({ answer: z.string().trim().max(5000) });

/** Records the claimant's answer; documents are uploaded separately by the route. */
export async function recordClaimantReply(token: string, answer: string, documentCount: number) {
  const request = await resolveClaimantToken(token);
  if (!request) return null;
  if (!answer && documentCount === 0) {
    throw new ClaimantRequestError("EMPTY_REPLY", "Bitte schreiben Sie eine Antwort oder laden Sie mindestens ein Dokument hoch.");
  }

  if (answer) {
    await prisma.message.create({
      data: { tenantId: request.tenantId, claimId: request.claimId, authorType: "CUSTOMER", visibility: "CUSTOMER", body: answer },
    });
  }
  await prisma.claimantRequest.update({ where: { id: request.id }, data: { respondedAt: request.respondedAt ?? new Date() } });

  await recordAuditLog({
    tenantId: request.tenantId,
    action: "CLAIMANT_REPLY_RECEIVED",
    targetType: "Claim",
    targetId: request.claimId,
    metadata: { claimantRequestId: request.id, documents: documentCount, answered: Boolean(answer) },
  });
  await notifyClaimStaff(request.tenantId, request.claimId, {
    type: "CLAIMANT_REPLY",
    title: `Antwort auf Rückfrage: ${request.claim.claimNumber}`,
    body: `Die meldende Person hat geantwortet${documentCount ? ` und ${documentCount} Dokument(e) hochgeladen` : ""}.`,
  }).catch(() => undefined);

  return { tenantId: request.tenantId, claimId: request.claimId };
}
