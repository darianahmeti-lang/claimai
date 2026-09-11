import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { recordAuditLog } from "@/services/audit-service";
import { ForbiddenError } from "@/server/tenant-context";

export const createMessageSchema = z.object({
  body: z.string().min(1).max(5000),
  visibility: z.enum(["INTERNAL", "CUSTOMER"]),
});

/** Internal notes are never visible to customers; enforced by `visibility` + separate customer read paths (spec §67). */
export async function createMessage(
  tenantId: string,
  claimId: string,
  authorType: "AGENT" | "CUSTOMER" | "SYSTEM",
  authorUserId: string | null,
  input: z.infer<typeof createMessageSchema>,
) {
  const claim = await prisma.claim.findFirst({ where: { id: claimId, tenantId } });
  if (!claim) throw new ForbiddenError("Claim not found in this tenant.");

  if (authorType === "CUSTOMER" && input.visibility === "INTERNAL") {
    throw new ForbiddenError("Customers cannot create internal notes.");
  }

  const message = await prisma.message.create({
    data: { tenantId, claimId, authorType, authorUserId: authorUserId ?? undefined, body: input.body, visibility: input.visibility },
  });

  await recordAuditLog({ tenantId, actorUserId: authorUserId, action: "CLAIM_UPDATED", targetType: "Message", targetId: message.id, metadata: { claimId } });
  return message;
}

/** Customer-facing message list — internal notes are filtered out at the query level, not just in the UI. */
export async function listCustomerVisibleMessages(tenantId: string, claimId: string) {
  return prisma.message.findMany({ where: { tenantId, claimId, visibility: "CUSTOMER" }, orderBy: { createdAt: "asc" } });
}
