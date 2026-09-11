import { describe, it, expect } from "vitest";
import { evaluateRule, ruleDefinitionSchema } from "@/domain/rule-engine";

const baseCtx = { amountCents: 0, claimType: "Fahrzeug", documentCount: 0, priority: "MEDIUM", documentTypes: [] as string[] };

describe("rule engine", () => {
  it("evaluates a simple amount threshold rule", () => {
    const def = ruleDefinitionSchema.parse({
      condition: { field: "amountCents", op: "gt", value: 1_000_000 },
      actions: [{ type: "SET_PRIORITY", value: "HIGH" }],
    });

    const under = evaluateRule(def, { ...baseCtx, amountCents: 500_000 });
    expect(under.matched).toBe(false);

    const over = evaluateRule(def, { ...baseCtx, amountCents: 1_500_000 });
    expect(over.matched).toBe(true);
    expect(over.actions).toEqual([{ type: "SET_PRIORITY", value: "HIGH" }]);
  });

  it("supports compound AND conditions", () => {
    const def = ruleDefinitionSchema.parse({
      condition: {
        all: [
          { field: "claimType", op: "eq", value: "Fahrzeug" },
          { field: "documentCount", op: "eq", value: 0 },
        ],
      },
      actions: [{ type: "SET_STATUS", value: "NEEDS_INFORMATION" }],
    });

    expect(evaluateRule(def, baseCtx).matched).toBe(true);
    expect(evaluateRule(def, { ...baseCtx, documentCount: 1 }).matched).toBe(false);
  });

  it("supports OR and NOT conditions", () => {
    const def = ruleDefinitionSchema.parse({
      condition: { not: { any: [{ field: "hasDocumentType", op: "eq", value: "registration" }] } },
      actions: [{ type: "FLAG", value: "missing_registration" }],
    });
    expect(evaluateRule(def, baseCtx).matched).toBe(true);
    expect(evaluateRule(def, { ...baseCtx, documentTypes: ["registration"] }).matched).toBe(false);
  });

  it("never executes arbitrary code — invalid DSL shapes are rejected by the schema", () => {
    expect(() =>
      ruleDefinitionSchema.parse({
        condition: { field: "amountCents", op: "gt", value: "not-a-number-but-fine-for-strings" },
        actions: [{ type: "EVAL", value: "require('child_process').execSync('rm -rf /')" }],
      }),
    ).toThrow();
  });

  it("treats a missing field as non-matching for comparison ops", () => {
    const def = ruleDefinitionSchema.parse({
      condition: { field: "amountCents", op: "gt", value: 10 },
      actions: [{ type: "FLAG", value: "x" }],
    });
    expect(evaluateRule(def, { ...baseCtx, amountCents: null }).matched).toBe(false);
  });
});
