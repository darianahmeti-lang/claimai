import { NextRequest, NextResponse } from "next/server";
import { maskEmail } from "@/lib/privacy";
import { z } from "zod";
import { toApiResponse, ApiError } from "@/lib/api-error";
import { parseJsonBody } from "@/lib/api-handler";
import { requireSuperAdmin } from "@/server/tenant-context";
import { sendTestEmail } from "@/services/email-service";
import { config } from "@/lib/config";
import { recordAuditLog } from "@/services/audit-service";

const schema = z.object({ to: z.string().email() });

/**
 * "Send test email" — visible only to SUPER_ADMIN, and only in
 * development/staging by default (spec §58, §112, §184). In production it
 * still works (ops sometimes need to verify SMTP after a domain change)
 * but requires PRODUCTION_DATA_ALLOWED and never defaults to anyone's
 * personal address — the caller must supply `to` explicitly every time.
 */
export async function POST(req: NextRequest) {
  try {
    const session = await requireSuperAdmin();
    if (config.APP_ENV === "production" && !config.PRODUCTION_DATA_ALLOWED) {
      throw new ApiError(403, "PRODUCTION_GATE_CLOSED", "Test-E-Mails sind in Produktion erst nach Freigabe verfügbar.");
    }

    const input = await parseJsonBody(req, schema);
    const result = await sendTestEmail(input.to);

    await recordAuditLog({ actorUserId: session.user.id, action: "EMAIL_SENT", metadata: { kind: "test", to: maskEmail(input.to) } });

    return NextResponse.json(result);
  } catch (err) {
    return toApiResponse(err);
  }
}
