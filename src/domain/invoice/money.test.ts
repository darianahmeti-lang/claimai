import { describe, it, expect } from "vitest";
import { divRoundHalfUp, formatRappen, formatRateBp, lineAmountRappen, parseQuantityMilli, parseRappen, parseRateBp, percentOfRappen, roundTo5Rappen } from "@/domain/invoice/money";

describe("money in Rappen", () => {
  it("parses Swiss amount formats exactly, without floats", () => {
    expect(parseRappen("1'234.50")).toBe(123450);
    expect(parseRappen("1’234.5")).toBe(123450);
    expect(parseRappen("1 234,50")).toBe(123450);
    expect(parseRappen("CHF 89")).toBe(8900);
    expect(parseRappen("Fr. 12.–")).toBe(1200);
    expect(parseRappen("0.29")).toBe(29); // 0.29 * 100 is 28.999… as a float
    expect(parseRappen("-5.00")).toBe(-500);
    expect(parseRappen("12.345")).toBeNull();
    expect(parseRappen("abc")).toBeNull();
    expect(parseRappen(null)).toBeNull();
  });

  it("parses quantities to thousandths", () => {
    expect(parseQuantityMilli("2.5")).toBe(2500);
    expect(parseQuantityMilli("0,75")).toBe(750);
    expect(parseQuantityMilli("3")).toBe(3000);
    expect(parseQuantityMilli("1.2345")).toBeNull();
  });

  it("rounds half away from zero on integers", () => {
    expect(divRoundHalfUp(BigInt(5), BigInt(2))).toBe(BigInt(3));
    expect(divRoundHalfUp(BigInt(-5), BigInt(2))).toBe(BigInt(-3));
    expect(divRoundHalfUp(BigInt(4), BigInt(3))).toBe(BigInt(1));
  });

  it("computes line amounts and VAT to the Rappen, also for large amounts", () => {
    expect(lineAmountRappen(2500, 11500)).toBe(28750); // 2.5 h × 115.00
    expect(lineAmountRappen(333, 1000)).toBe(333); // 0.333 × 10.00 = 3.33
    expect(percentOfRappen(82250, 810)).toBe(6662); // 8.1 % of 822.50 = 66.6225
    expect(lineAmountRappen(999_999_000, 999_999_999)).toBe(999_998_999_000_001); // no precision loss
  });

  it("rounds to 5 Rappen and formats amounts and rates", () => {
    expect(roundTo5Rappen(88912)).toBe(88910);
    expect(roundTo5Rappen(88913)).toBe(88915);
    expect(formatRappen(123450)).toBe("CHF 1'234.50");
    expect(formatRappen(-500, "EUR")).toBe("EUR -5.00");
    expect(parseRateBp("8.1 %")).toBe(810);
    expect(parseRateBp("2,6")).toBe(260);
    expect(formatRateBp(810)).toBe("8.1 %");
    expect(formatRateBp(800)).toBe("8 %");
  });
});
