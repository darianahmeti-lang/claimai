import { NextRequest, NextResponse } from "next/server";
import { fileKind } from "@/lib/privacy";
import { z } from "zod";
import { toApiResponse, ApiError } from "@/lib/api-error";
import { createClaimSchema } from "@/domain/claim-input";
import { createClaim, maybeTriggerClaimAnalysis } from "@/services/claim-service";
import { uploadClaimDocument, DocumentUploadError } from "@/services/document-service";
import { checkRateLimit, clientIpFromHeaders } from "@/security/rate-limit";
import { prisma } from "@/lib/prisma";
import { recordUsage } from "@/services/billing-service";
import { logger } from "@/lib/logger";
import { verifyTurnstileToken } from "@/security/turnstile";

/**
 * Public, unauthenticated claim submission (spec §7, §83, §174, §208) — the
 * "Schaden melden" flow on the public website. Anonymous, so it is
 * bot/abuse-hardened: strict per-IP rate limit, a honeypot field, and
 * Cloudflare Turnstile verification (src/security/turnstile.ts) — the last
 * runs only if TURNSTILE_SECRET_KEY is configured, so local/dev/CI works
 * without any external credential, while production refuses to start
 * without it.
 *
 * Accepts multipart/form-data: a `payload` field (JSON matching the schema
 * below) plus zero or more `files` entries — the whole wizard (personal
 * data, claim details, documents, confirmation) is submitted atomically so
 * there is never an orphaned draft claim from an abandoned form.
 */
const publicClaimSchema = createClaimSchema.extend({
  tenantSlug: z.string().min(1),
  website: z.string().max(0).optional(), // honeypot: real users never fill this
  turnstileToken: z.string().optional(),
  confirmedAccurate: z.literal(true),
});

export async function POST(req: NextRequest) {
  try {
    const ip = clientIpFromHeaders(req.headers);
    const rl = await checkRateLimit("claim-create", ip);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: { code: "RATE_LIMITED", message: `Zu viele Anfragen. Bitte in ${rl.retryAfterSeconds}s erneut versuchen.` } },
        { status: 429 },
      );
    }

    const form = await req.formData();
    const rawPayload = form.get("payload");
    if (typeof rawPayload !== "string") {
      throw new ApiError(400, "MISSING_PAYLOAD", "Formulardaten fehlen.");
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawPayload);
    } catch {
      throw new ApiError(400, "INVALID_JSON", "Formulardaten sind ungültig.");
    }
    const input = publicClaimSchema.parse(parsed);

    if (input.website) {
      return NextResponse.json({ claimNumber: "CL-0000-000000" }, { status: 202 });
    }

    // Checked before the tenant lookup, so an unverified caller cannot use
    // this endpoint to probe which tenant slugs exist.
    const turnstile = await verifyTurnstileToken(input.turnstileToken, ip);
    if (turnstile === "failed") {
      throw new ApiError(403, "CAPTCHA_FAILED", "Die Sicherheitsprüfung ist fehlgeschlagen. Bitte laden Sie die Seite neu und versuchen Sie es erneut.");
    }

    const tenant = await prisma.tenant.findUnique({ where: { slug: input.tenantSlug } });
    if (!tenant || tenant.status !== "ACTIVE") {
      throw new ApiError(404, "TENANT_NOT_FOUND", "Unbekannter oder inaktiver Mandant.");
    }

    const { claim, isDuplicate } = await createClaim(tenant.id, input, { source: "PORTAL" });
    if (!isDuplicate) await recordUsage(tenant.id, "claimsCreated");

    const files = form.getAll("files").filter((f): f is File => f instanceof File);
    const uploadResults: { filename: string; ok: boolean; reason?: string }[] = [];

    for (const file of files.slice(0, 20)) {
      try {
        const buffer = Buffer.from(await file.arrayBuffer());
        await uploadClaimDocument({ tenantId: tenant.id, claimId: claim.id, file: buffer, originalFilename: file.name });
        uploadResults.push({ filename: file.name, ok: true });
      } catch (err) {
        const reason = err instanceof DocumentUploadError ? err.message : "Upload fehlgeschlagen.";
        uploadResults.push({ filename: file.name, ok: false, reason });
        logger.warn("Public claim document upload failed", { claimId: claim.id, fileKind: fileKind(file.name), reason });
      }
    }

    // Covers the zero-document case immediately; when documents were
    // attached, this is a no-op here and fires later once their async
    // scan+extract pipeline finishes (see document-scan/document-extract
    // handlers), so AI analysis never runs against partially-uploaded data.
    await maybeTriggerClaimAnalysis(tenant.id, claim.id).catch(() => undefined);

    return NextResponse.json(
      {
        claimNumber: claim.claimNumber,
        claimId: claim.id,
        status: claim.status,
        submittedAt: claim.createdAt,
        documents: uploadResults,
      },
      { status: 201 },
    );
  } catch (err) {
    return toApiResponse(err);
  }
}
