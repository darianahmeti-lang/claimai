import { NextRequest, NextResponse } from "next/server";
import { handleStripeWebhook } from "@/services/billing-service";
import { logger } from "@/lib/logger";

/**
 * Stripe webhook receiver (spec §38, §99). Kept outside /api/v1 auth/CSRF
 * middleware paths since Stripe calls it directly with its own signature
 * (verified inside handleStripeWebhook) rather than a session cookie.
 */
export async function POST(req: NextRequest) {
  const signature = req.headers.get("stripe-signature");
  if (!signature) {
    return NextResponse.json({ error: { code: "MISSING_SIGNATURE", message: "Missing Stripe signature." } }, { status: 400 });
  }

  const rawBody = await req.text();

  try {
    await handleStripeWebhook(rawBody, signature);
    return NextResponse.json({ received: true });
  } catch (err) {
    logger.error("Stripe webhook processing failed", { error: err instanceof Error ? err.message : String(err) });
    return NextResponse.json({ error: { code: "WEBHOOK_ERROR", message: "Webhook processing failed." } }, { status: 400 });
  }
}
