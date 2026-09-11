import { z } from "zod";

/**
 * Tenant-configurable claim rule engine (spec §46). Rules are stored as
 * validated JSON and interpreted by this tree-walking evaluator — there is
 * no eval()/new Function() anywhere, so a tenant admin can never inject
 * arbitrary code through a rule definition.
 */

const conditionSchema: z.ZodType<Condition> = z.lazy(() =>
  z.union([
    z.object({ all: z.array(conditionSchema) }),
    z.object({ any: z.array(conditionSchema) }),
    z.object({ not: conditionSchema }),
    z.object({
      field: z.enum(["amountCents", "claimType", "documentCount", "priority", "hasDocumentType"]),
      op: z.enum(["eq", "neq", "gt", "gte", "lt", "lte", "contains", "missing"]),
      value: z.union([z.string(), z.number(), z.boolean()]).optional(),
    }),
  ]),
);

type Condition =
  | { all: Condition[] }
  | { any: Condition[] }
  | { not: Condition }
  | { field: string; op: string; value?: string | number | boolean };

const actionSchema = z.union([
  z.object({ type: z.literal("SET_PRIORITY"), value: z.enum(["LOW", "MEDIUM", "HIGH", "URGENT"]) }),
  z.object({ type: z.literal("SET_STATUS"), value: z.enum(["NEEDS_INFORMATION", "MANUAL_REVIEW"]) }),
  z.object({ type: z.literal("REQUIRE_DOCUMENT_TYPE"), value: z.string() }),
  z.object({ type: z.literal("FLAG"), value: z.string() }),
]);

export const ruleDefinitionSchema = z.object({
  condition: conditionSchema,
  actions: z.array(actionSchema).min(1),
});

export type RuleDefinition = z.infer<typeof ruleDefinitionSchema>;
export type RuleAction = z.infer<typeof actionSchema>;

export interface RuleEvaluationContext {
  amountCents: number | null;
  claimType: string;
  documentCount: number;
  priority: string;
  documentTypes: string[];
}

function evaluateCondition(cond: Condition, ctx: RuleEvaluationContext): boolean {
  if ("all" in cond) return cond.all.every((c) => evaluateCondition(c, ctx));
  if ("any" in cond) return cond.any.some((c) => evaluateCondition(c, ctx));
  if ("not" in cond) return !evaluateCondition(cond.not, ctx);

  const { field, op, value } = cond;

  if (field === "hasDocumentType") {
    const has = ctx.documentTypes.includes(String(value));
    return op === "eq" ? has : op === "neq" ? !has : false;
  }

  const actual: string | number | null =
    field === "amountCents" ? ctx.amountCents
    : field === "claimType" ? ctx.claimType
    : field === "documentCount" ? ctx.documentCount
    : field === "priority" ? ctx.priority
    : null;

  if (op === "missing") return actual === null || actual === undefined;

  if (actual === null || actual === undefined) return false;

  switch (op) {
    case "eq":
      return actual === value;
    case "neq":
      return actual !== value;
    case "gt":
      return Number(actual) > Number(value);
    case "gte":
      return Number(actual) >= Number(value);
    case "lt":
      return Number(actual) < Number(value);
    case "lte":
      return Number(actual) <= Number(value);
    case "contains":
      return String(actual).toLowerCase().includes(String(value).toLowerCase());
    default:
      return false;
  }
}

export function evaluateRule(
  definition: RuleDefinition,
  ctx: RuleEvaluationContext,
): { matched: boolean; actions: RuleAction[] } {
  const matched = evaluateCondition(definition.condition, ctx);
  return { matched, actions: matched ? definition.actions : [] };
}
