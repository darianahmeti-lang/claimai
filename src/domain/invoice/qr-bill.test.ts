import { describe, it, expect } from "vitest";
import { parseQrBill, parseSwicoS1 } from "@/domain/invoice/qr-bill";

/** A synthetic QR-bill payload in the field order of the SIX implementation guidelines. */
function payload(over: Partial<Record<number, string>> = {}, extra: string[] = []): string {
  const lines = [
    "SPC", "0200", "1",
    "CH4431999123000889012",
    "S", "Sanitär Beispiel AG", "Bahnhofstrasse", "12", "8400", "Winterthur", "CH",
    "", "", "", "", "", "", "",
    "889.12", "CHF",
    "S", "Erika Muster", "Musterweg", "1", "8006", "Zürich", "CH",
    "QRR", "210000000003139471430009017",
    "Rechnung 2026-123",
    "EPD",
  ];
  for (const [i, v] of Object.entries(over)) lines[Number(i)] = v!;
  return [...lines, ...extra].join("\r\n");
}

describe("Swiss QR-bill payload", () => {
  it("reads creditor, amount, currency, reference and message", () => {
    const r = parseQrBill(payload());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data).toMatchObject({
      iban: "CH4431999123000889012",
      isQrIban: true,
      creditor: { name: "Sanitär Beispiel AG", postalCode: "8400", town: "Winterthur", country: "CH" },
      amountRappen: 88912,
      currency: "CHF",
      debtor: { name: "Erika Muster", postalCode: "8006", town: "Zürich" },
      referenceType: "QRR",
      reference: "210000000003139471430009017",
      message: "Rechnung 2026-123",
      billing: null,
    });
  });

  it("reads the Swico S1 billing information: invoice number, date, UID and VAT", () => {
    const r = parseQrBill(payload({}, ["//S1/10/2026-123/11/260315/30/123456788/32/8.1:822.50"]));
    expect(r.ok && r.data.billing).toEqual({ invoiceNumber: "2026-123", invoiceDate: "2026-03-15", uid: "CHE123456788", vat: [{ rateBp: 810, netRappen: 82250 }] });
    expect(parseSwicoS1("//S1/32/8.1:1000;2.6:50")?.vat).toEqual([{ rateBp: 810, netRappen: 100000 }, { rateBp: 260, netRappen: 5000 }]);
    expect(parseSwicoS1("free text")).toBeNull();
    expect(parseSwicoS1("//S1/10/A\\/2026\\/7/11/260101")).toMatchObject({ invoiceNumber: "A/2026/7", invoiceDate: "2026-01-01" });
  });

  it("accepts a bill without amount (the payer fills it in)", () => {
    const r = parseQrBill(payload({ 18: "" }));
    expect(r.ok && r.data.amountRappen).toBeNull();
  });

  it("reads a combined (K) address", () => {
    const r = parseQrBill(payload({ 4: "K", 6: "Bahnhofstrasse 12", 7: "8400 Winterthur", 8: "", 9: "" }));
    expect(r.ok && r.data.creditor).toEqual({ name: "Sanitär Beispiel AG", postalCode: "8400", town: "Winterthur", country: "CH" });
  });

  it("rejects payloads that are not, or not complete, Swiss QR codes", () => {
    expect(parseQrBill("BCD\n001\n1\nSCT").ok).toBe(false); // EPC (SEPA) QR code
    expect(parseQrBill(payload().replace("EPD", "XXX")).ok).toBe(false);
    expect(parseQrBill(payload({ 1: "0100" })).ok).toBe(false);
  });

  it("enforces the reference rules between IBAN type and reference type", () => {
    const fail = (over: Partial<Record<number, string>>) => {
      const r = parseQrBill(payload(over));
      return r.ok ? [] : r.errors;
    };
    expect(fail({ 3: "CH4431999123000889013" })).toContain("IBAN ungültig (Prüfziffer).");
    expect(fail({ 28: "210000000003139471430009018" })).toContain("QR-Referenz ungültig (Prüfziffer).");
    expect(fail({ 3: "CH9300762011623852957" })).toContain("QR-Referenz ohne QR-IBAN.");
    expect(fail({ 27: "SCOR", 28: "RF18539007547034" })).toContain("Creditor Reference mit QR-IBAN nicht zulässig.");
    expect(fail({ 3: "CH9300762011623852957", 27: "SCOR", 28: "RF18539007547034" })).toEqual([]);
    expect(fail({ 3: "CH9300762011623852957", 27: "NON", 28: "" })).toEqual([]);
    expect(fail({ 27: "NON", 28: "" })).toContain("QR-IBAN verlangt eine QR-Referenz.");
    expect(fail({ 18: "889.1" })).toContain("Betrag «889.1» ungültig.");
    expect(fail({ 19: "USD" })).toContain("Währung «USD» ist nicht CHF oder EUR.");
  });
});
