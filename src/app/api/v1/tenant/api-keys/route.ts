import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { toApiResponse } from "@/lib/api-error";
import { parseJsonBody } from "@/lib/api-handler";
import { requireTenantContext, requireRole } from "@/server/tenant-context";
import { listApiKeys, createApiKey } from "@/services/api-key-service";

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

const schema = z.object({ name: z.string().min(1).max(100) });

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireTenantContext();
    requireRole(ctx, ["TENANT_ADMIN"]);
    const input = await parseJsonBody(req, schema);
    const { rawKey } = await createApiKey(ctx.tenant.id, ctx.session.userId, input.name);
    // Shown exactly once — never retrievable again (spec §100).
    return NextResponse.json({ apiKey: rawKey }, { status: 201 });
  } catch (err) {
    return toApiResponse(err);
  }
}
