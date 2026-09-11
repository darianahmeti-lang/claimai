import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { toApiResponse } from "@/lib/api-error";
import { parseJsonBody } from "@/lib/api-handler";
import { requireTenantContext } from "@/server/tenant-context";
import { listNotifications, markNotificationRead } from "@/services/notification-service";

export async function GET() {
  try {
    const ctx = await requireTenantContext();
    const notifications = await listNotifications(ctx.tenant.id, ctx.session.userId);
    return NextResponse.json({ notifications });
  } catch (err) {
    return toApiResponse(err);
  }
}

const schema = z.object({ notificationId: z.string().uuid() });

export async function PATCH(req: NextRequest) {
  try {
    const ctx = await requireTenantContext();
    const input = await parseJsonBody(req, schema);
    await markNotificationRead(ctx.tenant.id, ctx.session.userId, input.notificationId);
    return NextResponse.json({ success: true });
  } catch (err) {
    return toApiResponse(err);
  }
}
