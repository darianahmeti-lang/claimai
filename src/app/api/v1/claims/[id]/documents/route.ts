import { NextRequest, NextResponse } from "next/server";
import { toApiResponse, ApiError } from "@/lib/api-error";
import { requireTenantContext } from "@/server/tenant-context";
import { assertClaimAccessible } from "@/server/claim-authz";
import { getClaimForTenant } from "@/services/claim-service";
import { uploadClaimDocument, DocumentUploadError } from "@/services/document-service";
import { checkRateLimit, clientIpFromHeaders } from "@/security/rate-limit";
import { recordUsage } from "@/services/billing-service";

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const ctx = await requireTenantContext();
    const claim = await getClaimForTenant(ctx.tenant.id, id);
    assertClaimAccessible(ctx, claim);

    const ip = clientIpFromHeaders(req.headers);
    const rl = await checkRateLimit("upload", `${ctx.session.userId}:${ip}`);
    if (!rl.allowed) throw new ApiError(429, "RATE_LIMITED", "Zu viele Uploads.");

    const form = await req.formData();
    const files = form.getAll("files").filter((f): f is File => f instanceof File);
    if (files.length === 0) throw new ApiError(400, "NO_FILES", "Keine Dateien angehängt.");

    const results = [];
    for (const file of files) {
      try {
        const buffer = Buffer.from(await file.arrayBuffer());
        const { documentId } = await uploadClaimDocument({
          tenantId: ctx.tenant.id,
          claimId: claim.id,
          file: buffer,
          originalFilename: file.name,
          uploadedById: ctx.session.userId,
        });
        await recordUsage(ctx.tenant.id, "documentsUploaded");
        results.push({ filename: file.name, documentId, ok: true });
      } catch (err) {
        results.push({ filename: file.name, ok: false, reason: err instanceof DocumentUploadError ? err.message : "Fehler" });
      }
    }

    return NextResponse.json({ results }, { status: 201 });
  } catch (err) {
    return toApiResponse(err);
  }
}
