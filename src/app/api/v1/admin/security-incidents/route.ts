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
    const incidents = await prisma.securityIncident.findMany({ orderBy: { detectedAt: "desc" } });
    return NextResponse.json({ incidents });
  } catch (err) {
    return toApiResponse(err);
  }
}

const schema = z.object({
  severity: z.enum(["LOW", "MEDIUM", "HIGH", "CRITICAL"]),
  description: z.string().min(1).max(2000),
  affectedTenantId: z.string().uuid().optional(),
  affectedDataTypes: z.array(z.string()).default([]),
});

export async function POST(req: NextRequest) {
  try {
    const session = await requireSuperAdmin();
    const input = await parseJsonBody(req, schema);
    const incident = await prisma.securityIncident.create({ data: { ...input, owner: session.user.email } });
    await recordAuditLog({ actorUserId: session.user.id, action: "SECURITY_INCIDENT_CREATED", targetType: "SecurityIncident", targetId: incident.id, tenantId: input.affectedTenantId });
    return NextResponse.json({ incident }, { status: 201 });
  } catch (err) {
    return toApiResponse(err);
  }
}
