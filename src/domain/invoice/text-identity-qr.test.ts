import { describe, it, expect } from "vitest";
import { documentFingerprints, invoiceFingerprintsFromQr } from "@/domain/invoice/text-identity";

const payload = ["SPC", "0200", "1", "CH4431999123000889012", "S", "Sanitär Beispiel AG", "", "", "8400", "Winterthur", "CH", "", "", "", "", "", "", "", "726.97", "CHF", "", "", "", "", "", "", "", "QRR", "210000000003139471430009017", "", "EPD", "//S1/10/2026-308/11/260401/30/123456788"].join("\n");

describe("invoice fingerprints from the QR code", () => {
  it("identifies an invoice by its payment reference, account and Swico data — also without any text", () => {
    const keys = invoiceFingerprintsFromQr(payload).map((f) => `${f.strength} ${f.key}`);
    expect(keys).toEqual([
      "STRONG REF:210000000003139471430009017",
      "STRONG UIDNR:CHE123456788:2026308",
      "STRONG IBANNR:CH4431999123000889012:2026308",
      "POSSIBLE IBANAMT:CH4431999123000889012:72697:2026-04-01",
    ]);
    expect(documentFingerprints("", payload).length).toBe(4);
  });

  it("ignores missing or invalid codes and merges text and QR keys without duplicates", () => {
    expect(invoiceFingerprintsFromQr(null)).toEqual([]);
    expect(invoiceFingerprintsFromQr("SPC\n0100")).toEqual([]);
    const text = "Sanitär Beispiel AG\nMWST-Nr. CHE-123.456.788 MWST\nRechnung Nr. 2026-308 vom 01.04.2026\nIBAN CH44 3199 9123 0008 8901 2";
    const keys = documentFingerprints(text, payload).map((f) => f.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).toContain("REF:210000000003139471430009017");
  });
});
