import { NextRequest, NextResponse } from "next/server";
import { toApiResponse } from "@/lib/api-error";
import { requireTenantContext } from "@/server/tenant-context";
import { assertClaimAccessible } from "@/server/claim-authz";
import { getClaimForTenant } from "@/services/claim-service";
import { getDownloadableDocument } from "@/services/document-service";
import { getStorageProvider } from "@/storage";
import { config } from "@/lib/config";

/**
 * Signed, short-lived, authenticated download (spec §90). The storage key
 * (a UUID) is never exposed directly to the client and the original
 * filename is never used to locate the file.
 */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string; documentId: string }> }) {
  try {
    const { id, documentId } = await params;
    const ctx = await requireTenantContext();
    const claim = await getClaimForTenant(ctx.tenant.id, id);
    assertClaimAccessible(ctx, claim);

    const document = await getDownloadableDocument(ctx.tenant.id, claim.id, documentId, ctx.session.userId);

    const signedUrl = await getStorageProvider().getSignedDownloadUrl(
      document.storageKey,
      config.STORAGE_SIGNED_URL_TTL_SECONDS,
      document.sanitizedFilename,
    );

    if (signedUrl) {
      return NextResponse.redirect(signedUrl, { status: 302 });
    }

    // Mock storage: stream bytes directly since there is no real signed-URL scheme locally.
    const buffer = await getStorageProvider().getObject(document.storageKey);
    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        "Content-Type": document.mimeType,
        "Content-Disposition": `attachment; filename="${document.sanitizedFilename}"`,
        "Cache-Control": "private, max-age=0, no-store",
      },
    });
  } catch (err) {
    return toApiResponse(err);
  }
}
