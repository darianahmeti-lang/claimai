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
/** Types the browser may show inline. Everything else is always a download. */
const PREVIEWABLE = new Set(["application/pdf", "image/jpeg", "image/png"]);

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string; documentId: string }> }) {
  try {
    const { id, documentId } = await params;
    const ctx = await requireTenantContext();
    const claim = await getClaimForTenant(ctx.tenant.id, id);
    assertClaimAccessible(ctx, claim);

    // ?preview=1 opens PDFs and photos in the browser; the bytes were
    // type-checked from their content and malware-scanned before release.
    // Same access rules as a download: tenant, claim, policyholder's own
    // claim, released by the scanner; the view is audited.
    const wantsPreview = req.nextUrl.searchParams.get("preview") === "1";
    const document = await getDownloadableDocument(ctx.tenant.id, claim.id, documentId, ctx.session.userId, {
      preview: (mimeType) => wantsPreview && PREVIEWABLE.has(mimeType),
    });
    const inline = wantsPreview && PREVIEWABLE.has(document.mimeType);
    const signedUrl = await getStorageProvider().getSignedDownloadUrl(
      document.storageKey,
      config.STORAGE_SIGNED_URL_TTL_SECONDS,
      document.sanitizedFilename,
      inline ? "inline" : "attachment",
    );

    if (signedUrl) {
      return NextResponse.redirect(signedUrl, { status: 302 });
    }

    // Mock storage: stream bytes directly since there is no real signed-URL scheme locally.
    const buffer = await getStorageProvider().getObject(document.storageKey);
    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        "Content-Type": document.mimeType,
        "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${document.sanitizedFilename}"`,
        "Cache-Control": "private, max-age=0, no-store",
        "X-Content-Type-Options": "nosniff",
        // The uploaded bytes never run as part of ClaimAI: no script, no
        // framing; photos are additionally sandboxed. PDFs keep the browser's
        // own viewer, which a sandbox would block.
        "Content-Security-Policy": document.mimeType.startsWith("image/")
          ? "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'; sandbox"
          : "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; object-src 'self'; frame-ancestors 'none'",
      },
    });
  } catch (err) {
    return toApiResponse(err);
  }
}
