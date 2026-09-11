import Stripe from "stripe";
import { prisma } from "@/lib/prisma";
import { config, featureEnabled } from "@/lib/config";
import { getPlan, PLANS } from "@/lib/plans";
import { logger } from "@/lib/logger";

let stripeClient: Stripe | null = null;
function getStripe(): Stripe {
  if (!stripeClient) {
    if (!config.STRIPE_SECRET_KEY) throw new Error("Stripe is not configured.");
    stripeClient = new Stripe(config.STRIPE_SECRET_KEY);
  }
  return stripeClient;
}

export function billingIsLive(): boolean {
  return featureEnabled("FEATURE_STRIPE") && config.BILLING_PROVIDER === "stripe" && Boolean(config.STRIPE_SECRET_KEY);
}

/**
 * Creates a Stripe Checkout session, or — when Stripe is not configured
 * (the default for a pilot/demo) — activates the plan directly in mock
 * mode so the pricing/upgrade flow is always demonstrable end-to-end
 * (spec §38, §192: never claim real pricing without configured Stripe).
 */
export async function startCheckout(tenantId: string, planId: string, successUrl: string, cancelUrl: string) {
  const plan = getPlan(planId);
  if (!plan) throw new Error("Unknown plan.");

  if (!billingIsLive()) {
    await prisma.subscription.upsert({
      where: { tenantId },
      create: { tenantId, plan: planId, status: "ACTIVE" },
      update: { plan: planId, status: "ACTIVE" },
    });
    return { mode: "mock" as const, redirectUrl: successUrl };
  }

  const priceId = plan.priceEnvKey ? config[plan.priceEnvKey] : undefined;
  if (!priceId) throw new Error(`No Stripe price configured for plan ${planId}.`);

  const tenant = await prisma.tenant.findUniqueOrThrow({ where: { id: tenantId }, include: { subscription: true } });
  const stripe = getStripe();

  const customerId =
    tenant.subscription?.stripeCustomerId ??
    (await stripe.customers.create({ name: tenant.name, metadata: { tenantId } })).id;

  const session = await stripe.checkout.sessions.create({
    mode: "subscription",
    customer: customerId,
    line_items: [{ price: priceId, quantity: 1 }],
    success_url: successUrl,
    cancel_url: cancelUrl,
    client_reference_id: tenantId,
  });

  await prisma.subscription.upsert({
    where: { tenantId },
    create: { tenantId, plan: planId, status: "INCOMPLETE", stripeCustomerId: customerId },
    update: { stripeCustomerId: customerId },
  });

  return { mode: "stripe" as const, redirectUrl: session.url! };
}

export async function createBillingPortalSession(tenantId: string, returnUrl: string): Promise<string> {
  if (!billingIsLive()) throw new Error("Stripe billing portal is not configured.");
  const subscription = await prisma.subscription.findUniqueOrThrow({ where: { tenantId } });
  if (!subscription.stripeCustomerId) throw new Error("No Stripe customer for this tenant.");
  const stripe = getStripe();
  const session = await stripe.billingPortal.sessions.create({ customer: subscription.stripeCustomerId, return_url: returnUrl });
  return session.url;
}

/** Verifies the Stripe webhook signature and applies the event idempotently (spec §38, §99, §148). */
export async function handleStripeWebhook(rawBody: string, signature: string): Promise<void> {
  if (!config.STRIPE_WEBHOOK_SECRET) throw new Error("Stripe webhook secret not configured.");
  const stripe = getStripe();
  const event = stripe.webhooks.constructEvent(rawBody, signature, config.STRIPE_WEBHOOK_SECRET);

  // Idempotency: Stripe event IDs are unique; skip if we've already recorded this invoice/event.
  switch (event.type) {
    case "customer.subscription.updated":
    case "customer.subscription.created": {
      const sub = event.data.object as Stripe.Subscription;
      const tenantId = sub.metadata?.tenantId ?? (await findTenantByCustomer(sub.customer as string));
      if (tenantId) {
        await prisma.subscription.updateMany({
          where: { tenantId },
          data: {
            status: mapStripeStatus(sub.status),
            stripeSubscriptionId: sub.id,
            currentPeriodEnd: new Date((sub as unknown as { current_period_end: number }).current_period_end * 1000),
          },
        });
      }
      break;
    }
    case "invoice.paid":
    case "invoice.payment_failed": {
      const invoice = event.data.object as Stripe.Invoice;
      const existing = invoice.id ? await prisma.invoice.findUnique({ where: { stripeInvoiceId: invoice.id } }) : null;
      if (!existing) {
        const subscriptionId = (invoice as unknown as { subscription?: string }).subscription;
        const localSub = subscriptionId
          ? await prisma.subscription.findFirst({ where: { stripeSubscriptionId: subscriptionId } })
          : null;
        if (localSub) {
          await prisma.invoice.create({
            data: {
              subscriptionId: localSub.id,
              stripeInvoiceId: invoice.id,
              amountCents: invoice.amount_paid || invoice.amount_due,
              currency: invoice.currency.toUpperCase(),
              status: invoice.status ?? "unknown",
            },
          });
        }
      }
      break;
    }
    default:
      logger.debug("Unhandled Stripe webhook event", { type: event.type });
  }
}

async function findTenantByCustomer(customerId: string): Promise<string | null> {
  const sub = await prisma.subscription.findFirst({ where: { stripeCustomerId: customerId } });
  return sub?.tenantId ?? null;
}

function mapStripeStatus(status: Stripe.Subscription.Status): "TRIALING" | "ACTIVE" | "PAST_DUE" | "CANCELED" | "INCOMPLETE" {
  switch (status) {
    case "trialing":
      return "TRIALING";
    case "active":
      return "ACTIVE";
    case "past_due":
    case "unpaid":
      return "PAST_DUE";
    case "canceled":
      return "CANCELED";
    default:
      return "INCOMPLETE";
  }
}

export async function recordUsage(tenantId: string, field: "claimsCreated" | "documentsUploaded" | "aiTokensUsed" | "apiCalls", delta = 1) {
  const period = new Date().toISOString().slice(0, 7); // YYYY-MM
  await prisma.usageRecord.upsert({
    where: { tenantId_period: { tenantId, period } },
    create: { tenantId, period, [field]: delta },
    update: { [field]: { increment: delta } },
  });
}

export { PLANS };
