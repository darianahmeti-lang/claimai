import { NextRequest, NextResponse } from "next/server";
import { toApiResponse, ApiError } from "@/lib/api-error";
import { requireTenantContext, requireRole } from "@/server/tenant-context";
import { getClaimForTenant } from "@/services/claim-service";
import { claimAnalyzeQueue } from "@/jobs/queue";
import { checkRateLimit } from "@/security/rate-limit";
import { featureEnabled } from "@/lib/config";

/** Manually (re-)triggers AI analysis for a claim (spec §11, §105). */
export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    if (!featureEnabled("FEATURE_AI_ANALYSIS")) {
      throw new ApiError(403, "FEATURE_DISABLED", "AI-Analyse ist für diesen Mandanten nicht aktiviert.");
    }
    const { id } = await params;
    const ctx = await requireTenantContext();
    requireRole(ctx, ["TENANT_ADMIN", "MANAGER", "CLAIMS_AGENT"]);

    const claim = await getClaimForTenant(ctx.tenant.id, id);

    const rl = await checkRateLimit("ai-analysis", ctx.tenant.id);
    if (!rl.allowed) throw new ApiError(429, "RATE_LIMITED", "AI-Analyse-Kontingent für diesen Mandanten erschöpft.");

    await claimAnalyzeQueue.add("analyze", { claimId: claim.id, tenantId: ctx.tenant.id });

    return NextResponse.json({ queued: true });
  } catch (err) {
    return toApiResponse(err);
  }
}
