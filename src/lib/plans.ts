/** Billing plan catalogue (spec §38). Prices live in config, never hardcoded in UI copy. */
export const PLANS = [
  {
    id: "starter",
    name: "Starter",
    priceChf: 499,
    priceEnvKey: "STRIPE_PRICE_STARTER" as const,
    limits: { claimsPerMonth: 100, users: 5, aiAnalysesPerMonth: 100 },
    features: ["Schadenmeldungen", "Dokumenten-Upload", "AI-Analyse (Basis)", "E-Mail-Benachrichtigungen"],
  },
  {
    id: "professional",
    name: "Professional",
    priceChf: 1499,
    priceEnvKey: "STRIPE_PRICE_PROFESSIONAL" as const,
    limits: { claimsPerMonth: 1000, users: 25, aiAnalysesPerMonth: 1000 },
    features: ["Alles aus Starter", "Regel-Engine", "Webhooks", "API-Zugriff", "Erweiterte Reports"],
  },
  {
    id: "enterprise",
    name: "Enterprise",
    priceChf: null, // "custom" — never presented as a fixed number without a configured contract
    priceEnvKey: null,
    limits: { claimsPerMonth: null, users: null, aiAnalysesPerMonth: null },
    features: ["Alles aus Professional", "Single Sign-on (OpenID Connect)", "Dedizierte Region", "Individuelle Aufbewahrungsfristen", "Priorisierter Support"],
  },
] as const;

export type PlanId = (typeof PLANS)[number]["id"];

export function getPlan(id: string) {
  return PLANS.find((p) => p.id === id);
}
