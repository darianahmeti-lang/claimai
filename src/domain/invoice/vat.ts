/**
 * Swiss VAT rates (MWST/TVA/IVA), versioned by the date they apply from.
 * Source: Eidgenössische Steuerverwaltung ESTV, «MWST-Steuersätze» and
 * «Entwicklung der MWST-Steuersätze» (estv.admin.ch). Rates are in basis
 * points (810 = 8.1 %). A new period is added here, never edited in place,
 * so invoices from earlier years keep being checked against the rates of
 * their time.
 */
export type VatRateKind = "STANDARD" | "REDUCED" | "ACCOMMODATION";

export interface VatPeriod {
  validFrom: string;
  rates: Record<VatRateKind, number>;
  source: string;
}

export const SWISS_VAT_PERIODS: readonly VatPeriod[] = [
  { validFrom: "2024-01-01", rates: { STANDARD: 810, REDUCED: 260, ACCOMMODATION: 380 }, source: "ESTV, MWST-Sätze ab 1.1.2024" },
  { validFrom: "2018-01-01", rates: { STANDARD: 770, REDUCED: 250, ACCOMMODATION: 370 }, source: "ESTV, MWST-Sätze 2018–2023" },
  { validFrom: "2011-01-01", rates: { STANDARD: 800, REDUCED: 250, ACCOMMODATION: 380 }, source: "ESTV, MWST-Sätze 2011–2017" },
];

/** The period in force on a date (YYYY-MM-DD); null before the first known period. */
export function vatPeriodOn(date: string): VatPeriod | null {
  return SWISS_VAT_PERIODS.find((p) => p.validFrom <= date) ?? null;
}

export type RateAssessment =
  | { status: "VALID"; kind: VatRateKind | "ZERO"; period: VatPeriod | null }
  | { status: "PREVIOUS_PERIOD"; kind: VatRateKind; period: VatPeriod }
  | { status: "UNKNOWN_RATE" };

/**
 * Is this rate a Swiss VAT rate on that date? A rate of the previous period
 * is reported separately: around a rate change the service date, not the
 * invoice date, decides, so it is a point to check rather than an error.
 * Without a date any rate that was ever in force counts as valid.
 */
export function assessVatRate(rateBp: number, documentDate: string | null): RateAssessment {
  if (rateBp === 0) return { status: "VALID", kind: "ZERO", period: null };
  const kindIn = (p: VatPeriod) => (Object.keys(p.rates) as VatRateKind[]).find((k) => p.rates[k] === rateBp) ?? null;
  if (!documentDate) {
    for (const p of SWISS_VAT_PERIODS) {
      const kind = kindIn(p);
      if (kind) return { status: "VALID", kind, period: p };
    }
    return { status: "UNKNOWN_RATE" };
  }
  const index = SWISS_VAT_PERIODS.findIndex((p) => p.validFrom <= documentDate);
  if (index === -1) return { status: "UNKNOWN_RATE" };
  const current = SWISS_VAT_PERIODS[index];
  const kind = kindIn(current);
  if (kind) return { status: "VALID", kind, period: current };
  const previous = SWISS_VAT_PERIODS[index + 1];
  const previousKind = previous ? kindIn(previous) : null;
  if (previous && previousKind) return { status: "PREVIOUS_PERIOD", kind: previousKind, period: previous };
  return { status: "UNKNOWN_RATE" };
}
