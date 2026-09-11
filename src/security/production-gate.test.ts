import { describe, it, expect } from "vitest";
import { assertProductionDataAllowed, ProductionGateClosedError } from "@/security/production-gate";

describe("production data gate", () => {
  it("does not block writes outside production (test/dev env)", () => {
    expect(() => assertProductionDataAllowed()).not.toThrow();
  });

  it("exports a dedicated error type for the gate", () => {
    expect(new ProductionGateClosedError()).toBeInstanceOf(Error);
  });
});
