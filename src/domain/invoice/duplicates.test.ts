import { describe, it, expect } from "vitest";
import { findDuplicateInvoices, invoiceFingerprints } from "@/domain/invoice/duplicates";

describe("duplicate invoices", () => {
  const original = { issuerUid: "CHE-123.456.788 MWST", iban: "CH93 0076 2011 6238 5295 7", invoiceNumber: "2026-0123", paymentReference: "210000000003139471430009017", grossRappen: 88912, documentDate: "2026-03-15" };

  it("recognises the same invoice by payment reference or by issuer and number, however formatted", () => {
    const others = [
      { item: "same-ref", identity: { paymentReference: "21 00000 00003 13947 14300 09017" } },
      { item: "same-uid-number", identity: { issuerUid: "CHE123456788", invoiceNumber: "2026 0123" } },
      { item: "same-iban-number", identity: { iban: "CH9300762011623852957", invoiceNumber: "20260123" } },
      { item: "other-number", identity: { issuerUid: "CHE-123.456.788", invoiceNumber: "2026-0124" } },
      { item: "other-issuer", identity: { issuerUid: "CHE-999.999.996", invoiceNumber: "2026-0123" } },
    ];
    const matches = findDuplicateInvoices(original, others);
    expect(matches.map((m) => [m.other, m.strength])).toEqual([
      ["same-ref", "STRONG"],
      ["same-uid-number", "STRONG"],
      ["same-iban-number", "STRONG"],
    ]);
    expect(matches[0].reasons).toEqual(["gleiche Zahlungsreferenz"]);
  });

  it("flags same account, amount and date without a number only as possible", () => {
    const matches = findDuplicateInvoices(
      { iban: original.iban, grossRappen: 88912, documentDate: "2026-03-15" },
      [
        { item: "possible", identity: { iban: "CH9300762011623852957", grossRappen: 88912, documentDate: "2026-03-15" } },
        { item: "other-amount", identity: { iban: original.iban, grossRappen: 88910, documentDate: "2026-03-15" } },
      ],
    );
    expect(matches).toEqual([{ other: "possible", strength: "POSSIBLE", reasons: ["gleiches Empfängerkonto, gleicher Betrag und gleiches Datum"] }]);
  });

  it("puts strong matches first and builds no fingerprint from too little data", () => {
    const matches = findDuplicateInvoices(original, [
      { item: "possible", identity: { iban: original.iban, grossRappen: 88912, documentDate: "2026-03-15" } },
      { item: "strong", identity: { paymentReference: original.paymentReference } },
    ]);
    expect(matches.map((m) => m.other)).toEqual(["strong", "possible"]);
    expect(invoiceFingerprints({ invoiceNumber: "12" })).toEqual([]);
    expect(invoiceFingerprints({})).toEqual([]);
  });
});
