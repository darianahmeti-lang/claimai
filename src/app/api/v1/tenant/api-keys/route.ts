import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { toApiResponse, ApiError } from "@/lib/api-error";
import { parseJsonBody } from "@/lib/api-handler";
import { requireTenantContext, requireRole } from "@/server/tenant-context";
import { listApiKeys, createApiKey, API_KEY_LIFETIMES_DAYS, ApiKeyLifetimeError } from "@/services/api-key-service";

export async function GET() {
  try {
    const ctx = await requireTenantContext();
    requireRole(ctx, ["TENANT_ADMIN"]);
    const keys = await listApiKeys(ctx.tenant.id);
    return NextResponse.json({ keys });
  } catch (err) {
    return toApiResponse(err);
  }
}

const schema = z.object({
  name: z.string().trim().min(1).max(100),
  expiresInDays: z.coerce.number().refine((d) => (API_KEY_LIFETIMES_DAYS as readonly number[]).includes(d), "Ungültige Laufzeit.").default(365),
});

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireTenantContext();
    requireRole(ctx, ["TENANT_ADMIN"]);
    const input = await parseJsonBody(req, schema);
    const { rawKey, expiresAt } = await createApiKey(ctx.tenant.id, ctx.session.userId, input.name, input.expiresInDays);
    // Shown exactly once — never retrievable again (spec §100).
    return NextResponse.json({ apiKey: rawKey, expiresAt }, { status: 201 });
  } catch (err) {
    if (err instanceof ApiKeyLifetimeError) return toApiResponse(new ApiError(400, err.code, err.message));
    return toApiResponse(err);
  }
}
