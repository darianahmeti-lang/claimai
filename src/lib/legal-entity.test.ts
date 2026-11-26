import { describe, it, expect } from "vitest";
import { legalEntityFrom } from "@/lib/legal-entity";

const COMPLETE = {
  LEGAL_COMPANY_NAME: "Beispiel AG",
  LEGAL_COMPANY_ADDRESS: "Musterstrasse 1, 0000 Testhausen",
  LEGAL_CONTACT_EMAIL: "kontakt@example.com",
  LEGAL_PHONE: undefined,
  LEGAL_REPRESENTATIVES: undefined,
  LEGAL_REGISTER_ENTRY: undefined,
  LEGAL_VAT_ID: undefined,
};

describe("legalEntityFrom", () => {
  it("returns the provider when name, address and contact email are set", () => {
    expect(legalEntityFrom(COMPLETE)).toEqual({
      name: "Beispiel AG",
      address: "Musterstrasse 1, 0000 Testhausen",
      email: "kontakt@example.com",
      phone: undefined,
      representatives: undefined,
      registerEntry: undefined,
      vatId: undefined,
    });
  });

  it.each(["LEGAL_COMPANY_NAME", "LEGAL_COMPANY_ADDRESS", "LEGAL_CONTACT_EMAIL"] as const)(
    "returns nothing without %s, so no page shows a half-filled provider",
    (key) => {
      expect(legalEntityFrom({ ...COMPLETE, [key]: undefined })).toBeNull();
    },
  );

  it("passes the optional details through", () => {
    const entity = legalEntityFrom({
      ...COMPLETE,
      LEGAL_PHONE: "+41 00 000 00 00",
      LEGAL_REPRESENTATIVES: "Erika Muster",
      LEGAL_REGISTER_ENTRY: "CHE-000.000.000",
      LEGAL_VAT_ID: "CHE-000.000.000 MWST",
    });
    expect(entity).toMatchObject({
      phone: "+41 00 000 00 00",
      representatives: "Erika Muster",
      registerEntry: "CHE-000.000.000",
      vatId: "CHE-000.000.000 MWST",
    });
  });
});
