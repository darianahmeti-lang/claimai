/**
 * Money in Rappen (integer minor units). Amounts are parsed from text without
 * ever going through a binary float, and all arithmetic is integer (BigInt
 * where a product could exceed 2^53), so a check never reports a difference
 * that only floating-point rounding created.
 */

const THOUSANDS = /['’   ]/g;

/** "1'234.50", "1 234,5", "-12.00", "CHF 89" → Rappen; null if not a plain amount. */
export function parseRappen(text: string | null | undefined): number | null {
  if (text === null || text === undefined) return null;
  const s = text.replace(/^(CHF|EUR|Fr\.?|SFr\.?)\s*/i, "").replace(THOUSANDS, "").trim();
  const m = /^(-)?(\d{1,13})(?:[.,](\d{1,2}))?(?:\.[-–]|,[-–])?$/.exec(s);
  if (!m) return null;
  const rappen = Number(m[2]) * 100 + Number((m[3] ?? "").padEnd(2, "0") || "0");
  return m[1] ? -rappen : rappen;
}

/** A decimal quantity ("2.5", "0,75", "3") in thousandths, exact. */
export function parseQuantityMilli(text: string | null | undefined): number | null {
  if (text === null || text === undefined) return null;
  const m = /^(-)?(\d{1,9})(?:[.,](\d{1,3}))?$/.exec(text.replace(THOUSANDS, "").trim());
  if (!m) return null;
  const milli = Number(m[2]) * 1000 + Number((m[3] ?? "").padEnd(3, "0") || "0");
  return m[1] ? -milli : milli;
}

/** a / b rounded half away from zero, on integers. */
export function divRoundHalfUp(a: bigint, b: bigint): bigint {
  const zero = BigInt(0);
  const negative = a < zero !== b < zero;
  const absA = a < zero ? -a : a;
  const absB = b < zero ? -b : b;
  const q = (absA * BigInt(2) + absB) / (absB * BigInt(2));
  return negative ? -q : q;
}

/** quantity × unit price, in Rappen, rounded to the Rappen. */
export function lineAmountRappen(quantityMilli: number, unitPriceRappen: number): number {
  return Number(divRoundHalfUp(BigInt(quantityMilli) * BigInt(unitPriceRappen), BigInt(1000)));
}

/** amount × rate (in basis points, 810 = 8.1 %), rounded to the Rappen. */
export function percentOfRappen(baseRappen: number, rateBp: number): number {
  return Number(divRoundHalfUp(BigInt(baseRappen) * BigInt(rateBp), BigInt(10000)));
}

/** Swiss cash rounding to 5 Rappen. */
export function roundTo5Rappen(rappen: number): number {
  return Number(divRoundHalfUp(BigInt(rappen), BigInt(5))) * 5;
}

/** CHF 1'234.50 */
export function formatRappen(rappen: number, currency = "CHF"): string {
  const sign = rappen < 0 ? "-" : "";
  const abs = Math.abs(rappen);
  const francs = String(Math.floor(abs / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, "'");
  return `${currency} ${sign}${francs}.${String(abs % 100).padStart(2, "0")}`;
}

/** "8.1" / "8,1 %" / "2.60" → basis points (810); null if not a rate. */
export function parseRateBp(text: string | null | undefined): number | null {
  if (text === null || text === undefined) return null;
  const m = /^(\d{1,2})(?:[.,](\d{1,2}))?\s*%?$/.exec(text.trim());
  if (!m) return null;
  return Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0") || "0");
}

export function formatRateBp(rateBp: number): string {
  const whole = Math.floor(rateBp / 100);
  const frac = rateBp % 100;
  return `${whole}${frac ? `.${String(frac).padStart(2, "0").replace(/0$/, "")}` : ""} %`;
}
