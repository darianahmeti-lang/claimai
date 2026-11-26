import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { ApiError, toApiResponse } from "@/lib/api-error";
import { parseJsonBody } from "@/lib/api-handler";
import { requireTenantContext, requireRole } from "@/server/tenant-context";
import { billingIsLive, startCheckout } from "@/services/billing-service";
import { config } from "@/lib/config";

const schema = z.object({ planId: z.enum(["starter", "professional"]) });

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireTenantContext();
    requireRole(ctx, ["TENANT_ADMIN"]);
    const input = await parseJsonBody(req, schema);

    // An expected state, not a fault: answer it as a conflict with the
    // message the settings page shows, rather than as a 500. startCheckout
    // refuses on its own as well, so no subscription is created either way.
    if (!billingIsLive()) {
      throw new ApiError(
        409,
        "BILLING_NOT_CONFIGURED",
        "Online-Abrechnung ist noch nicht eingerichtet. Es wurde kein Abonnement aktiviert.",
      );
    }

    const result = await startCheckout(
      ctx.tenant.id,
      input.planId,
      `${config.APP_URL}/app/settings/billing?success=1`,
      `${config.APP_URL}/app/settings/billing?canceled=1`,
    );
    return NextResponse.json(result);
  } catch (err) {
    return toApiResponse(err);
  }
}
