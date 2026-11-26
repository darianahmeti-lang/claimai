import { NextRequest, NextResponse } from "next/server";
import { toApiResponse, ApiError } from "@/lib/api-error";
import { checkRateLimit, clientIpFromHeaders } from "@/security/rate-limit";
import { hashToken } from "@/security/password";
import { MAX_UPLOAD_REQUEST_BYTES } from "@/security/file-validation";
import { resolveClaimantToken, recordClaimantReply, ClaimantRequestError } from "@/services/claimant-request-service";
import { uploadClaimDocument, DocumentUploadError } from "@/services/document-service";

/**
 * The claimant's answer to a question, sent from /rueckfrage/[token]. No
 * account: the link token is the authorisation, and it only ever reaches
 * the one claim it was created for. Same upload checks as for staff
 * (type by content, size, malware scan before release).
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  try {
    const { token } = await params;
    const ip = clientIpFromHeaders(req.headers);
    const rl = await checkRateLimit("claimant-reply", `${hashToken(token).slice(0, 32)}:${ip}`);
    if (!rl.allowed) throw new ApiError(429, "RATE_LIMITED", "Zu viele Versuche. Bitte später erneut versuchen.");

    const length = Number(req.headers.get("content-length"));
    if (!Number.isFinite(length) || length <= 0) throw new ApiError(411, "LENGTH_REQUIRED", "Die Grösse der Anfrage fehlt.");
    if (length > MAX_UPLOAD_REQUEST_BYTES) throw new ApiError(413, "PAYLOAD_TOO_LARGE", "Die Dateien sind zu gross (max. 25 MB pro Datei, 100 MB insgesamt).");

    const request = await resolveClaimantToken(token);
    if (!request) throw new ApiError(404, "LINK_INVALID", "Dieser Link ist ungültig oder abgelaufen.");

    const form = await req.formData();
    const answer = String(form.get("answer") ?? "").trim().slice(0, 5000);
    const files = form.getAll("files").filter((f): f is File => f instanceof File && f.size > 0).slice(0, 10);

    const results: { filename: string; ok: boolean; reason?: string }[] = [];
    for (const file of files) {
      try {
        await uploadClaimDocument({
          tenantId: request.tenantId,
          claimId: request.claimId,
          file: Buffer.from(await file.arrayBuffer()),
          originalFilename: file.name,
          uploadedById: null,
        });
        results.push({ filename: file.name, ok: true });
      } catch (err) {
        results.push({ filename: file.name, ok: false, reason: err instanceof DocumentUploadError ? err.message : "Upload fehlgeschlagen." });
      }
    }

    const uploaded = results.filter((r) => r.ok).length;
    const recorded = await recordClaimantReply(token, answer, uploaded);
    if (!recorded) throw new ApiError(404, "LINK_INVALID", "Dieser Link ist ungültig oder abgelaufen.");
    return NextResponse.json({ success: true, documents: results });
  } catch (err) {
    if (err instanceof ClaimantRequestError) return toApiResponse(new ApiError(400, err.code, err.message));
    return toApiResponse(err);
  }
}
