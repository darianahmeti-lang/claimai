import { config } from "@/lib/config";

/**
 * Production data gate (spec §204-206).
 *
 * `config.ts` fails fast at startup for missing/insecure configuration, but
 * PRODUCTION_DATA_ALLOWED is enforced here instead, at the point real data
 * would be written — so an operator can run the app in production with
 * everything wired up ("configured") while still being blocked from
 * accepting real customer data until they explicitly flip the flag after
 * completing the production checklist (docs/DEPLOYMENT.md).
 */
export class ProductionGateClosedError extends Error {
  constructor() {
    super(
      "PRODUCTION_DATA_ALLOWED is false: this environment is not yet approved to store real (non-synthetic) customer data.",
    );
  }
}

export function assertProductionDataAllowed(): void {
  if (config.APP_ENV === "production" && !config.PRODUCTION_DATA_ALLOWED) {
    throw new ProductionGateClosedError();
  }
}
