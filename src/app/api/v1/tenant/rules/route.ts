import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { toApiResponse } from "@/lib/api-error";
import { parseJsonBody } from "@/lib/api-handler";
import { requireTenantContext, requireRole } from "@/server/tenant-context";
import { listRules, createRule } from "@/services/rules-service";
import { ruleDefinitionSchema } from "@/domain/rule-engine";

export async function GET() {
  try {
    const ctx = await requireTenantContext();
    requireRole(ctx, ["TENANT_ADMIN", "MANAGER"]);
    const rules = await listRules(ctx.tenant.id);
    return NextResponse.json({ rules });
  } catch (err) {
    return toApiResponse(err);
  }
}

const schema = z.object({ name: z.string().min(1).max(150), definition: ruleDefinitionSchema });

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireTenantContext();
    requireRole(ctx, ["TENANT_ADMIN", "MANAGER"]);
    const input = await parseJsonBody(req, schema);
    const rule = await createRule(ctx.tenant.id, ctx.session.userId, input.name, input.definition);
    return NextResponse.json({ rule }, { status: 201 });
  } catch (err) {
    return toApiResponse(err);
  }
}
