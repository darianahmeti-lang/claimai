import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { toApiResponse } from "@/lib/api-error";
import { parseJsonBody } from "@/lib/api-handler";
import { requireSuperAdmin } from "@/server/tenant-context";
import { prisma } from "@/lib/prisma";
import { recordAuditLog } from "@/services/audit-service";

export async function GET() {
  try {
    await requireSuperAdmin();
    const tenants = await prisma.tenant.findMany({
      include: { _count: { select: { claims: true, memberships: true } }, subscription: true },
      orderBy: { createdAt: "desc" },
    });
    return NextResponse.json({ tenants });
  } catch (err) {
    return toApiResponse(err);
  }
}

const schema = z.object({ name: z.string().min(2).max(150), slug: z.string().min(2).max(80), dataRegion: z.enum(["CH", "EU", "OTHER"]).default("CH") });

export async function POST(req: NextRequest) {
  try {
    const session = await requireSuperAdmin();
    const input = await parseJsonBody(req, schema);
    const tenant = await prisma.tenant.create({ data: input });
    await recordAuditLog({ tenantId: tenant.id, actorUserId: session.user.id, action: "TENANT_SETTINGS_CHANGED", targetType: "Tenant", targetId: tenant.id, metadata: { created: true } });
    return NextResponse.json({ tenant }, { status: 201 });
  } catch (err) {
    return toApiResponse(err);
  }
}
