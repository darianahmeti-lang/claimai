import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { toApiResponse } from "@/lib/api-error";
import { parseJsonBody } from "@/lib/api-handler";
import { getCurrentSession } from "@/security/session";
import { UnauthorizedError, ForbiddenError, ACTIVE_TENANT_COOKIE } from "@/server/tenant-context";
import { prisma } from "@/lib/prisma";
import { isProduction } from "@/lib/config";

const schema = z.object({ tenantId: z.string().uuid() });

export async function POST(req: NextRequest) {
  try {
    const session = await getCurrentSession();
    if (!session) throw new UnauthorizedError();
    const input = await parseJsonBody(req, schema);

    const membership = await prisma.membership.findFirst({ where: { userId: session.userId, tenantId: input.tenantId, status: "ACTIVE" } });
    if (!membership) throw new ForbiddenError("Not a member of this tenant.");

    const res = NextResponse.json({ success: true });
    res.cookies.set(ACTIVE_TENANT_COOKIE, input.tenantId, {
      httpOnly: true,
      secure: isProduction,
      sameSite: "lax",
      path: "/",
    });
    return res;
  } catch (err) {
    return toApiResponse(err);
  }
}
