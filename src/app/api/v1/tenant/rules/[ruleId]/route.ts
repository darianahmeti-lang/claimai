import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { toApiResponse } from "@/lib/api-error";
import { parseJsonBody } from "@/lib/api-handler";
import { requireTenantContext, requireRole } from "@/server/tenant-context";
import { updateRule } from "@/services/rules-service";
import { ruleDefinitionSchema } from "@/domain/rule-engine";

const schema = z.object({ definition: ruleDefinitionSchema, enabled: z.boolean() });

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ ruleId: string }> }) {
  try {
    const { ruleId } = await params;
    const ctx = await requireTenantContext();
    requireRole(ctx, ["TENANT_ADMIN", "MANAGER"]);
    const input = await parseJsonBody(req, schema);
    const rule = await updateRule(ctx.tenant.id, ctx.session.userId, ruleId, input.definition, input.enabled);
    return NextResponse.json({ rule });
  } catch (err) {
    return toApiResponse(err);
  }
}
