import type { RuleAction, RuleDefinition } from "@/domain/rule-engine";
import { CLAIM_STATUS_LABEL } from "@/domain/claim-status-label";
import { PRIORITY_LABEL } from "@/domain/labels";
import type { ClaimPriority, ClaimStatus } from "@prisma/client";

/**
 * A rule in plain German for the settings page ("Wenn Schadensumme > CHF
 * 10'000.00, dann Priorität «Hoch»"), instead of its stored JSON. Pure and
 * total: unknown shapes are described generically, never thrown on.
 */
const FIELD: Record<string, string> = {
  amountCents: "Schadensumme",
  claimType: "Schadentyp",
  documentCount: "Anzahl Dokumente",
  priority: "Priorität",
  hasDocumentType: "Dokumenttyp",
};

const OP: Record<string, string> = {
  eq: "=",
  neq: "≠",
  gt: ">",
  gte: "≥",
  lt: "<",
  lte: "≤",
  contains: "enthält",
};

function chf(cents: number): string {
  const [whole, fraction] = (cents / 100).toFixed(2).split(".");
  return `CHF ${whole.replace(/\B(?=(\d{3})+(?!\d))/g, "'")}.${fraction}`;
}

type Condition = RuleDefinition["condition"];

function value(field: string, v: unknown): string {
  if (field === "amountCents" && typeof v === "number") return chf(v);
  if (field === "priority" && typeof v === "string") return `«${PRIORITY_LABEL[v as ClaimPriority] ?? v}»`;
  if (typeof v === "string") return `«${v}»`;
  return String(v);
}

export function describeCondition(cond: Condition): string {
  if ("all" in cond) return cond.all.map(describeCondition).join(" und ") || "immer";
  if ("any" in cond) return `(${cond.any.map(describeCondition).join(" oder ")})`;
  if ("not" in cond) return `nicht (${describeCondition(cond.not)})`;
  const field = FIELD[cond.field] ?? cond.field;
  if (cond.field === "hasDocumentType") {
    // The engine evaluates only eq and neq here; anything else never matches, and the text says so.
    if (cond.op === "eq") return `Dokument vom Typ ${value("", cond.value)} vorhanden`;
    if (cond.op === "neq") return `kein Dokument vom Typ ${value("", cond.value)}`;
    return `nie erfüllt (Dokumenttyp mit «${cond.op}» wird nicht ausgewertet)`;
  }
  if (cond.op === "missing") return `${field} fehlt`;
  return `${field} ${OP[cond.op] ?? cond.op} ${value(cond.field, cond.value)}`;
}

export function describeAction(action: RuleAction): string {
  switch (action.type) {
    case "SET_PRIORITY":
      return `Priorität «${PRIORITY_LABEL[action.value]}»`;
    case "SET_STATUS":
      return `Status «${CLAIM_STATUS_LABEL[action.value as ClaimStatus]}»`;
    case "REQUIRE_DOCUMENT_TYPE":
      return `Dokument «${action.value}» verlangen`;
    case "FLAG":
      return `Hinweis «${action.value}»`;
  }
}

export function describeRule(definition: RuleDefinition): string {
  return `Wenn ${describeCondition(definition.condition)}, dann ${definition.actions.map(describeAction).join(", ")}`;
}
