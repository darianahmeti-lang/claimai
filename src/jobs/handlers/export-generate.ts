import { prisma } from "@/lib/prisma";
import { logger } from "@/lib/logger";
import { getStorageProvider } from "@/storage";
import { recordAuditLog } from "@/services/audit-service";
import type { ExportGenerateJob } from "@/jobs/queue";

const EXPORT_TTL_SECONDS = 24 * 60 * 60;

/**
 * Generates a personal-data export for a privacy request (spec §32-33,
 * §172). Runs asynchronously — large exports must never block a request —
 * and only ever includes data scoped to the requester's own tenant/user.
 */
export async function handleExportGenerate(data: ExportGenerateJob): Promise<void> {
  const request = await prisma.privacyRequest.findFirst({
    where: { id: data.privacyRequestId, tenantId: data.tenantId },
    include: { requestedBy: true },
  });
  if (!request) return;

  await prisma.privacyRequest.update({ where: { id: request.id }, data: { status: "IN_PROGRESS" } });

  try {
    const memberships = await prisma.membership.findMany({ where: { userId: request.requestedById } });
    const customer = await prisma.customer.findUnique({ where: { userId: request.requestedById } });

    const claims = customer
      ? await prisma.claim.findMany({
          where: { customerId: customer.id, tenantId: data.tenantId },
          include: { documents: true, messages: { where: { visibility: "CUSTOMER" } } },
        })
      : [];

    const exportPayload = {
      exportedAt: new Date().toISOString(),
      user: { id: request.requestedBy.id, email: request.requestedBy.email },
      memberships: memberships.map((m) => ({ tenantId: m.tenantId, role: m.role })),
      customerProfile: customer,
      claims,
    };

    const buffer = Buffer.from(JSON.stringify(exportPayload, null, 2), "utf-8");
    const storageKey = `exports/${request.tenantId}/${request.id}.json`;
    await getStorageProvider().putObject({ key: storageKey, body: buffer, contentType: "application/json" });

    await prisma.dataExport.upsert({
      where: { privacyRequestId: request.id },
      create: { privacyRequestId: request.id, storageKey, status: "READY", expiresAt: new Date(Date.now() + EXPORT_TTL_SECONDS * 1000) },
      update: { storageKey, status: "READY", expiresAt: new Date(Date.now() + EXPORT_TTL_SECONDS * 1000) },
    });

    await prisma.privacyRequest.update({ where: { id: request.id }, data: { status: "COMPLETED", completedAt: new Date() } });

    await recordAuditLog({
      tenantId: request.tenantId,
      actorUserId: request.requestedById,
      action: "DATA_EXPORTED",
      targetType: "PrivacyRequest",
      targetId: request.id,
    });
  } catch (err) {
    logger.error("export.generate failed", { privacyRequestId: request.id, error: String(err) });
    await prisma.dataExport.upsert({
      where: { privacyRequestId: request.id },
      create: { privacyRequestId: request.id, status: "FAILED" },
      update: { status: "FAILED" },
    });
    await prisma.privacyRequest.update({ where: { id: request.id }, data: { status: "REJECTED" } });
  }
}
