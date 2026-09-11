import { NextResponse } from "next/server";
import { toApiResponse, ApiError } from "@/lib/api-error";
import { requireTenantContext } from "@/server/tenant-context";
import { prisma } from "@/lib/prisma";
import { getStorageProvider } from "@/storage";

export async function GET(_req: Request, { params }: { params: Promise<{ requestId: string }> }) {
  try {
    const { requestId } = await params;
    const ctx = await requireTenantContext();
    const request = await prisma.privacyRequest.findFirst({
      where: { id: requestId, tenantId: ctx.tenant.id, requestedById: ctx.session.userId },
      include: { export: true },
    });
    if (!request?.export || request.export.status !== "READY" || !request.export.storageKey) {
      throw new ApiError(404, "EXPORT_NOT_READY", "Export ist noch nicht bereit.");
    }
    if (request.export.expiresAt && request.export.expiresAt < new Date()) {
      throw new ApiError(410, "EXPORT_EXPIRED", "Der Export-Link ist abgelaufen.");
    }

    const signedUrl = await getStorageProvider().getSignedDownloadUrl(request.export.storageKey, 300, "claimai-export.json");
    if (signedUrl) return NextResponse.redirect(signedUrl, { status: 302 });

    const buffer = await getStorageProvider().getObject(request.export.storageKey);
    return new NextResponse(new Uint8Array(buffer), {
      headers: { "Content-Type": "application/json", "Content-Disposition": 'attachment; filename="claimai-export.json"' },
    });
  } catch (err) {
    return toApiResponse(err);
  }
}
