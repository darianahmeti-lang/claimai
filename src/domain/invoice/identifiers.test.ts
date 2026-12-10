import { describe, it, expect } from "vitest";
import { formatUid, isQrIban, isValidCreditorReference, isValidIban, isValidQrReference, isValidUid, normalizeUid, qrReferenceCheckDigit } from "@/domain/invoice/identifiers";

describe("Swiss identifiers", () => {
  it("checks the UID check digit (modulo 11)", () => {
    // 1·5+2·4+3·3+4·2+5·7+6·6+7·5+8·4 = 168; 168 mod 11 = 3; 11 − 3 = 8
    expect(isValidUid("CHE-123.456.788 MWST")).toBe(true);
    expect(isValidUid("CHE123456788")).toBe(true);
    expect(isValidUid("CHE-123.456.789")).toBe(false);
    expect(normalizeUid("CHE-123.456.788 TVA")).toBe("CHE123456788");
    expect(formatUid("CHE123456788")).toBe("CHE-123.456.788");
    expect(isValidUid("123.456.788")).toBe(false);
  });

  it("rejects every UID whose computed check digit would be 10", () => {
    // Find a prefix with remainder 1 (check digit 10): no ninth digit makes it valid.
    const weights = [5, 4, 3, 2, 7, 6, 5, 4];
    let prefix = "";
    for (let n = 10000000; n < 10010000 && !prefix; n++) {
      const d = String(n).split("").map(Number);
      if (weights.reduce((s, w, i) => s + w * d[i], 0) % 11 === 1) prefix = String(n);
    }
    expect(prefix).not.toBe("");
    for (let last = 0; last <= 9; last++) expect(isValidUid(`CHE${prefix}${last}`)).toBe(false);
  });

  it("checks IBANs (modulo 97) and recognises QR-IBANs", () => {
    expect(isValidIban("CH93 0076 2011 6238 5295 7")).toBe(true);
    expect(isValidIban("CH93 0076 2011 6238 5295 8")).toBe(false);
    expect(isValidIban("CH93 0076 2011 6238 529")).toBe(false); // wrong length for CH
    expect(isQrIban("CH93 0076 2011 6238 5295 7")).toBe(false);
    expect(isQrIban("CH44 3199 9123 0008 8901 2")).toBe(true); // institution id 31999
  });

  it("checks QR references (recursive modulo 10)", () => {
    expect(isValidQrReference("21 00000 00003 13947 14300 09017")).toBe(true);
    expect(isValidQrReference("210000000003139471430009018")).toBe(false);
    expect(qrReferenceCheckDigit("21000000000313947143000901")).toBe(7);
    expect(isValidQrReference("12345")).toBe(false);
  });

  it("checks creditor references (ISO 11649, modulo 97)", () => {
    expect(isValidCreditorReference("RF18 5390 0754 7034")).toBe(true);
    expect(isValidCreditorReference("RF18539007547035")).toBe(false);
    expect(isValidCreditorReference("XX18539007547034")).toBe(false);
  });
});
