import { describe, it, expect } from "vitest";
import { invoiceFingerprintsFromText, invoiceIdentityFromText, invoiceNumberFromText } from "@/domain/invoice/text-identity";

const invoice = ["Sanitär Beispiel AG, 8400 Winterthur", "MWST-Nr. CHE-123.456.788 MWST", "Rechnung Nr. 2026-308 vom 01.04.2026", "Total CHF 699.95", "IBAN CH93 0076 2011 6238 5295 7"].join("\n");

describe("invoice identity from text", () => {
  it("reads number, UID and IBAN by their formats", () => {
    expect(invoiceIdentityFromText(invoice)).toEqual({ issuerUid: "CHE-123.456.788", iban: "CH93 0076 2011 6238 5295 7", invoiceNumber: "2026-308" });
  });

  it("reads invoice numbers in German, French and Italian", () => {
    expect(invoiceNumberFromText("Facture n° F-2026/77 du 03.02.2026")).toBe("F-2026/77");
    expect(invoiceNumberFromText("Fattura n. 1234 del 03.02.2026")).toBe("1234");
    expect(invoiceNumberFromText("Rechnungsnummer: RE-55012")).toBe("RE-55012");
    expect(invoiceNumberFromText("Rechnung vom 03.02.2026")).toBeNull(); // no number
  });

  it("gives quotes no identity", () => {
    expect(invoiceNumberFromText("Offerte Nr. 2026-101 vom 10.01.2026")).toBeNull();
    expect(invoiceFingerprintsFromText(invoice.replace("Rechnung", "Offerte"))).toEqual([]);
  });

  it("builds strong fingerprints only from an issuer plus a number", () => {
    expect(invoiceFingerprintsFromText(invoice).map((f) => [f.key, f.strength])).toEqual([
      ["UIDNR:CHE123456788:2026308", "STRONG"],
      ["IBANNR:CH9300762011623852957:2026308", "STRONG"],
    ]);
    expect(invoiceFingerprintsFromText("Rechnung Nr. 2026-308")).toEqual([]);
  });
});
