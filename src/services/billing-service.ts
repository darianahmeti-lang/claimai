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
 * Creates a real Stripe Checkout session for an insurer/enterprise tenant.
 * A missing billing configuration must never create or activate a local
 * subscription: paid access is only granted after a verified Stripe webhook.
 */
export async function startCheckout(tenantId: string, planId: string, successUrl: string, cancelUrl: string) {
  const plan = getPlan(planId);
  if (!plan || plan.id === "enterprise") throw new Error("Unknown or unsupported plan.");

  if (!billingIsLive()) {
    throw new Error("Online-Abrechnung ist noch nicht eingerichtet. Es wurde kein Abonnement aktiviert.");
  }

  const priceId = plan.priceEnvKey ? config[plan.priceEnvKey] : undefined;
  if (!priceId) throw new Error(`No Stripe price configured for plan ${planId}.`);

  const tenant = await prisma.tenant.findUniqueOrThrow({ where: { id: tenantId }, include: { subscription: true } });
  const stripe = getStripe();

  // Stripe idempotency prevents concurrent first-time checkouts from creating
  // multiple customer records for the same insurer tenant.
  const customerId =
    tenant.subscription?.stripeCustomerId ??
    (
      await stripe.customers.create(
        { name: tenant.name, metadata: { tenantId } },
        { idempotencyKey: `claimai-customer-${tenantId}` },
      )
    ).id;

  // Persist the customer before creating Checkout. If Checkout fails or the
  // request is retried, the tenant still reuses the same Stripe customer.
  await prisma.subscription.upsert({
    where: { tenantId },
    create: { tenantId, plan: planId, status: "INCOMPLETE", stripeCustomerId: customerId },
    update: { stripeCustomerId: customerId },
  });

  const session = await stripe.checkout.sessions.create({
    mode: "subscription",
    customer: customerId,
    line_items: [{ price: priceId, quantity: 1 }],
    success_url: successUrl,
    cancel_url: cancelUrl,
    client_reference_id: tenantId,
    subscription_data: { metadata: { tenantId, planId } },
  });

  if (!session.url) throw new Error("Stripe did not return a Checkout URL.");
  return { mode: "stripe" as const, redirectUrl: session.url };
}

export async function createBillingPortalSession(tenantId: string, returnUrl: string): Promise<string> {
  if (!billingIsLive()) throw new Error("Stripe billing portal is not configured.");
  const subscription = await prisma.subscription.findUniqueOrThrow({ where: { tenantId } });
  if (!subscription.stripeCustomerId) throw new Error("No Stripe customer for this tenant.");
  const stripe = getStripe();
  const session = await stripe.billingPortal.sessions.create({ customer: subscription.stripeCustomerId, return_url: returnUrl });
  return session.url;
}

/** Verifies Stripe signatures and applies subscription/invoice changes safely on webhook retries. */
export async function handleStripeWebhook(rawBody: string, signature: string): Promise<void> {
  if (!config.STRIPE_WEBHOOK_SECRET) throw new Error("Stripe webhook secret not configured.");
  const stripe = getStripe();
  const event = stripe.webhooks.constructEvent(rawBody, signature, config.STRIPE_WEBHOOK_SECRET);

  switch (event.type) {
    case "customer.subscription.updated":
    case "customer.subscription.created":
    case "customer.subscription.deleted": {
      const sub = event.data.object as Stripe.Subscription;
      const tenantId = sub.metadata?.tenantId ?? (await findTenantByCustomer(sub.customer as string));
      const currentPeriodEnd = (sub as unknown as { current_period_end?: number }).current_period_end;
      if (tenantId) {
        await prisma.subscription.updateMany({
          where: { tenantId },
          data: {
            status: event.type === "customer.subscription.deleted" ? "CANCELED" : mapStripeStatus(sub.status),
            ...(event.type !== "customer.subscription.deleted" && getPlan(sub.metadata?.planId ?? "")
              ? { plan: sub.metadata.planId }
              : {}),
            stripeSubscriptionId: sub.id,
            currentPeriodEnd: currentPeriodEnd ? new Date(currentPeriodEnd * 1000) : null,
          },
        });
      }
      break;
    }
    case "invoice.paid":
    case "invoice.payment_failed": {
      const invoice = event.data.object as Stripe.Invoice;
      const subscriptionId = getInvoiceSubscriptionId(invoice);
      const localSub = subscriptionId
        ? await prisma.subscription.findFirst({ where: { stripeSubscriptionId: subscriptionId } })
        : null;

      if (localSub && invoice.id) {
        const status = event.type === "invoice.paid" ? "paid" : "payment_failed";
        const existing = await prisma.invoice.findUnique({ where: { stripeInvoiceId: invoice.id } });

        // A delayed payment_failed delivery must never downgrade an invoice
        // that Stripe has already confirmed as paid.
        if (existing?.status !== "paid" || status === "paid") {
          await prisma.invoice.upsert({
            where: { stripeInvoiceId: invoice.id },
            create: {
              subscriptionId: localSub.id,
              stripeInvoiceId: invoice.id,
              amountCents: event.type === "invoice.paid" ? invoice.amount_paid : invoice.amount_due,
              currency: invoice.currency.toUpperCase(),
              status,
            },
            update: {
              amountCents: event.type === "invoice.paid" ? invoice.amount_paid : invoice.amount_due,
              currency: invoice.currency.toUpperCase(),
              status,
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

/** Stripe API versions expose the invoice subscription in legacy or parent details. */
function getInvoiceSubscriptionId(invoice: Stripe.Invoice): string | null {
  const value = invoice as unknown as {
    subscription?: string | { id: string } | null;
    parent?: { subscription_details?: { subscription?: string | { id: string } | null } | null } | null;
  };
  const subscription = value.subscription ?? value.parent?.subscription_details?.subscription;
  if (typeof subscription === "string") return subscription;
  if (subscription && typeof subscription.id === "string") return subscription.id;
  return null;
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
  const period = new Date().toISOString().slice(0, 7);
  await prisma.usageRecord.upsert({
    where: { tenantId_period: { tenantId, period } },
    create: { tenantId, period, [field]: delta },
    update: { [field]: { increment: delta } },
  });
}

export { PLANS };
