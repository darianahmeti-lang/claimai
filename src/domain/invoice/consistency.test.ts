import { describe, it, expect } from "vitest";
import { checkIssuerIdentifiers, crossCheckQrBill, type PrintedInvoice } from "@/domain/invoice/consistency";
import type { QrBillData } from "@/domain/invoice/qr-bill";

const qr: QrBillData = {
  iban: "CH4431999123000889012",
  isQrIban: true,
  creditor: { name: "Sanitär Beispiel AG", postalCode: "8400", town: "Winterthur", country: "CH" },
  amountRappen: 88912,
  currency: "CHF",
  debtor: null,
  referenceType: "QRR",
  reference: "210000000003139471430009017",
  message: null,
  billing: { invoiceNumber: "2026-123", invoiceDate: "2026-03-15", uid: "CHE123456788", vat: [{ rateBp: 810, netRappen: 82250 }] },
};
const printed: PrintedInvoice = { issuerUid: "CHE-123.456.788 MWST", iban: "CH44 3199 9123 0008 8901 2", invoiceNumber: "2026-123", documentDate: "2026-03-15", grossRappen: 88912, currency: "CHF", vatRatesBp: [810] };
const rules = (p: PrintedInvoice, q: QrBillData = qr) => crossCheckQrBill(p, q).map((f) => f.rule);

describe("printed invoice against its QR code", () => {
  it("finds nothing when they agree", () => {
    expect(crossCheckQrBill(printed, qr)).toEqual([]);
    expect(checkIssuerIdentifiers(printed)).toEqual([]);
  });

  it("reports a different amount with expected, actual and difference", () => {
    const f = crossCheckQrBill({ ...printed, grossRappen: 85000 }, qr);
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ rule: "QR_AMOUNT_MISMATCH", severity: "MEDIUM", expectedRappen: 85000, actualRappen: 88912, differenceRappen: 3912 });
  });

  it("treats a different account as the most serious mismatch", () => {
    const f = crossCheckQrBill({ ...printed, iban: "CH93 0076 2011 6238 5295 7" }, qr);
    expect(f.map((x) => [x.rule, x.severity])).toEqual([["QR_IBAN_MISMATCH", "HIGH"]]);
    expect(f[0].nextStep).toContain("nicht die der Rechnung");
  });

  it("compares invoice number, UID, date and VAT from the Swico billing data", () => {
    expect(rules({ ...printed, invoiceNumber: "2026 123" })).toEqual([]); // formatting only
    expect(rules({ ...printed, invoiceNumber: "2026-124" })).toEqual(["QR_INVOICE_NUMBER_MISMATCH"]);
    expect(rules({ ...printed, issuerUid: "CHE-999.999.996" })).toEqual(["QR_UID_MISMATCH"]);
    expect(rules({ ...printed, documentDate: "2026-03-16" })).toEqual(["QR_DATE_MISMATCH"]);
    expect(rules({ ...printed, vatRatesBp: [770] })).toEqual(["QR_VAT_MISMATCH"]);
    expect(rules(printed, { ...qr, billing: null })).toEqual([]);
    expect(rules({ ...printed, currency: "EUR" })).toEqual(["QR_CURRENCY_MISMATCH"]);
  });

  it("checks the printed UID and IBAN by their check digits", () => {
    expect(checkIssuerIdentifiers({ issuerUid: "CHE-123.456.789" }).map((f) => [f.rule, f.severity])).toEqual([["UID_INVALID", "LOW"]]);
    expect(checkIssuerIdentifiers({ iban: "CH93 0076 2011 6238 5295 8" }).map((f) => [f.rule, f.severity])).toEqual([["IBAN_INVALID", "MEDIUM"]]);
    expect(checkIssuerIdentifiers({ issuerUid: "keine UID" })).toEqual([]);
  });
});
