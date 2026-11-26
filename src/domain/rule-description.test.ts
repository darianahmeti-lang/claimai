import { describe, it, expect } from "vitest";
import { describeRule } from "@/domain/rule-description";

describe("describeRule", () => {
  it("describes the amount threshold rule the settings page creates", () => {
    expect(
      describeRule({ condition: { field: "amountCents", op: "gt", value: 1_000_000 }, actions: [{ type: "SET_PRIORITY", value: "HIGH" }] }),
    ).toBe("Wenn Schadensumme > CHF 10'000.00, dann Priorität «Hoch»");
  });

  it("describes combined conditions and several actions", () => {
    expect(
      describeRule({
        condition: {
          all: [
            { field: "claimType", op: "eq", value: "Fahrzeug" },
            { any: [{ field: "documentCount", op: "lt", value: 2 }, { not: { field: "hasDocumentType", op: "eq", value: "Polizeirapport" } }] },
          ],
        },
        actions: [
          { type: "SET_STATUS", value: "NEEDS_INFORMATION" },
          { type: "REQUIRE_DOCUMENT_TYPE", value: "Polizeirapport" },
        ],
      }),
    ).toBe(
      "Wenn Schadentyp = «Fahrzeug» und (Anzahl Dokumente < 2 oder nicht (Dokument vom Typ «Polizeirapport» vorhanden)), dann Status «Info benötigt», Dokument «Polizeirapport» verlangen",
    );
  });

  it("describes a missing value and a flag", () => {
    expect(describeRule({ condition: { field: "amountCents", op: "missing" }, actions: [{ type: "FLAG", value: "Betrag fehlt" }] })).toBe(
      "Wenn Schadensumme fehlt, dann Hinweis «Betrag fehlt»",
    );
  });
});

describe("describeRule with operators the engine does not evaluate", () => {
  it("says a document-type condition with another operator never applies", () => {
    expect(
      describeRule({ condition: { field: "hasDocumentType", op: "contains", value: "Polizeirapport" }, actions: [{ type: "FLAG", value: "x" }] }),
    ).toBe("Wenn nie erfüllt (Dokumenttyp mit «contains» wird nicht ausgewertet), dann Hinweis «x»");
  });
});
