import { NextResponse } from "next/server";
import { toApiResponse } from "@/lib/api-error";
import { getCurrentSession } from "@/security/session";
import { UnauthorizedError, listMembershipsForUser } from "@/server/tenant-context";

export async function GET() {
  try {
    const session = await getCurrentSession();
    if (!session) throw new UnauthorizedError();
    const memberships = await listMembershipsForUser(session.userId);
    return NextResponse.json({
      tenants: memberships.map((m) => ({ id: m.tenant.id, name: m.tenant.name, slug: m.tenant.slug, role: m.role })),
    });
  } catch (err) {
    return toApiResponse(err);
  }
}
