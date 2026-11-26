import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { toApiResponse } from "@/lib/api-error";
import { parseJsonBody } from "@/lib/api-handler";
import { requireTenantContext, requireRole } from "@/server/tenant-context";
import { listWebhooks, createWebhook, WEBHOOK_EVENTS } from "@/services/webhook-service";
import { WebhookUrlNotAllowedError } from "@/services/webhook-transport";
import { featureEnabled } from "@/lib/config";
import { ApiError } from "@/lib/api-error";

export async function GET() {
  try {
    const ctx = await requireTenantContext();
    requireRole(ctx, ["TENANT_ADMIN"]);
    const webhooks = await listWebhooks(ctx.tenant.id);
    return NextResponse.json({ webhooks });
  } catch (err) {
    return toApiResponse(err);
  }
}

const schema = z.object({ url: z.string().url().max(2000), events: z.array(z.enum(WEBHOOK_EVENTS)).min(1) });

export async function POST(req: NextRequest) {
  try {
    if (!featureEnabled("FEATURE_WEBHOOKS")) throw new ApiError(403, "FEATURE_DISABLED", "Webhooks sind nicht aktiviert.");
    const ctx = await requireTenantContext();
    requireRole(ctx, ["TENANT_ADMIN"]);
    const input = await parseJsonBody(req, schema);
    const { webhook, secret } = await createWebhook(ctx.tenant.id, ctx.session.userId, input.url, input.events);
    // Signing secret shown once, like an API key.
    return NextResponse.json({ webhook, secret }, { status: 201 });
  } catch (err) {
    if (err instanceof WebhookUrlNotAllowedError) return toApiResponse(new ApiError(400, "WEBHOOK_URL_NOT_ALLOWED", err.message));
    return toApiResponse(err);
  }
}
