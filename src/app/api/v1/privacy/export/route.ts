import { NextResponse } from "next/server";
import { toApiResponse } from "@/lib/api-error";
import { requireTenantContext } from "@/server/tenant-context";
import { createExportRequest } from "@/services/privacy-service";
import { prisma } from "@/lib/prisma";
import { getStorageProvider } from "@/storage";

export async function POST() {
  try {
    const ctx = await requireTenantContext();
    const request = await createExportRequest(ctx.tenant.id, ctx.session.userId);
    return NextResponse.json({ requestId: request.id, status: request.status }, { status: 202 });
  } catch (err) {
    return toApiResponse(err);
  }
}

export async function GET(req: Request) {
  try {
    const ctx = await requireTenantContext();
    const requestId = new URL(req.url).searchParams.get("requestId");
    if (!requestId) return NextResponse.json({ error: { code: "MISSING_ID", message: "requestId required" } }, { status: 400 });

    const request = await prisma.privacyRequest.findFirst({
      where: { id: requestId, tenantId: ctx.tenant.id, requestedById: ctx.session.userId },
      include: { export: true },
    });
    if (!request) return NextResponse.json({ error: { code: "NOT_FOUND", message: "Not found" } }, { status: 404 });

    let downloadUrl: string | null = null;
    if (request.export?.status === "READY" && request.export.storageKey) {
      downloadUrl = await getStorageProvider().getSignedDownloadUrl(request.export.storageKey, 300, "claimai-export.json");
    }

    return NextResponse.json({ status: request.status, exportStatus: request.export?.status, downloadUrl });
  } catch (err) {
    return toApiResponse(err);
  }
}
