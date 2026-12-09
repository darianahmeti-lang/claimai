import { z } from "zod";
import type { InvoiceAudit } from "@/ai/analysis/invoice-audit";

/**
 * Claim analysis, version 2.
 *
 * Two layers:
 *
 * - `modelAnalysisSchema` is what a provider must return. Every extracted
 *   value comes with evidence: the source (claim form or a document id) and
 *   a verbatim quote. The model is told to leave a value null rather than
 *   guess, and it has no field in which to state coverage, liability or a
 *   decision.
 * - `claimAnalysisSchema` is what ClaimAI stores and shows. The server adds
 *   what it can check itself: whether each quote really occurs in its
 *   source and supports the value (src/ai/analysis/verify.ts), rule-based
 *   findings (checks.ts), guardrail results (guardrails.ts), the policy
 *   facts from master data, and the final recommendation, which rules can
 *   raise but never lower.
 *
 * Recommendations are next steps for a person. None of them approves or
 * rejects a claim, and the claim workflow refuses decision transitions from
 * automated callers anyway (src/services/claim-service.ts).
 */

export const PROMPT_VERSION = "claim-analysis-v2.2";

export const RECOMMENDED_ACTIONS = [
  "REVIEW_STANDARD",
  "REVIEW_WITH_ATTENTION",
  "REQUEST_MORE_INFORMATION",
  "REFER_TO_SPECIALIST",
] as const;
export type RecommendedAction = (typeof RECOMMENDED_ACTIONS)[number];

export const DOCUMENT_TYPES = [
  "INVOICE",
  "QUOTE",
  "POLICE_REPORT",
  "PHOTO",
  "MEDICAL",
  "TRAVEL",
  "CORRESPONDENCE",
  "INVENTORY",
  "OTHER",
] as const;

export const SEVERITIES = ["LOW", "MEDIUM", "HIGH"] as const;
export type Severity = (typeof SEVERITIES)[number];

const text = (max: number) => z.string().max(max);

export const evidenceSchema = z.object({
  source: z.enum(["CLAIM_FORM", "DOCUMENT"]),
  documentId: z.string().max(64).nullable(),
  quote: text(400),
});
export type Evidence = z.infer<typeof evidenceSchema>;

const modelField = z.object({ value: text(300).nullable(), evidence: z.array(evidenceSchema).max(4) });
const modelAmount = z.object({
  /** Decimal with a dot, e.g. "1234.50". */
  amount: text(32).nullable(),
  currency: text(3).nullable(),
  evidence: z.array(evidenceSchema).max(4),
});

export const EXTRACTION_FIELDS = [
  "incidentDate",
  "incidentLocation",
  "postalCode",
  "municipality",
  "canton",
  "damageCause",
  "policyNumber",
  "vehiclePlate",
  "policeReportNumber",
] as const;
export type ExtractionField = (typeof EXTRACTION_FIELDS)[number];

export const modelAnalysisSchema = z.object({
  claimType: text(80),
  summary: text(1500),
  extraction: z.object({
    incidentDate: modelField,
    incidentLocation: modelField,
    postalCode: modelField,
    municipality: modelField,
    canton: modelField,
    damageCause: modelField,
    policyNumber: modelField,
    vehiclePlate: modelField,
    policeReportNumber: modelField,
    claimedAmount: modelAmount,
  }),
  lineItems: z
    .array(
      z.object({
        description: text(200),
        amount: text(32),
        currency: text(3),
        documentId: z.string().max(64).nullable(),
        evidence: z.array(evidenceSchema).max(2),
        // As printed on the line; "" when the line does not state it.
        quantity: text(16).default(""),
        unit: text(16).default(""),
        unitPrice: text(32).default(""),
        vatRate: text(8).default(""),
      }),
    )
    .max(40),
  documents: z
    .array(
      z.object({
        documentId: z.string().max(64),
        documentType: z.enum(DOCUMENT_TYPES),
        documentDate: text(10).nullable(),
        readable: z.boolean(),
        summary: text(400),
        // Invoices and quotes: header and totals as printed; "" when not stated.
        invoice: z
          .object({
            number: text(64),
            issuerUid: text(32),
            iban: text(42),
            netTotal: text(32),
            vatRate: text(8),
            vatAmount: text(32),
            grossTotal: text(32),
          })
          .default({ number: "", issuerUid: "", iban: "", netTotal: "", vatRate: "", vatAmount: "", grossTotal: "" }),
      }),
    )
    .max(30),
  missingInformation: z.array(z.object({ item: text(200), reason: text(400) })).max(20),
  findings: z
    .array(
      z.object({
        kind: z.enum(["INCONSISTENCY", "ANOMALY"]),
        description: text(500),
        severity: z.enum(SEVERITIES),
        evidence: z.array(evidenceSchema).max(4),
      }),
    )
    .max(20),
  recommendation: z.object({ action: z.enum(RECOMMENDED_ACTIONS), rationale: text(1200) }),
  draftResponse: text(4000),
});
export type ModelAnalysis = z.infer<typeof modelAnalysisSchema>;

// --- What is stored --------------------------------------------------------

export const VERIFICATION = ["VERIFIED", "MISMATCH", "UNVERIFIED", "IMAGE_SOURCE", "NOT_FOUND"] as const;
export type Verification = (typeof VERIFICATION)[number];

export interface VerifiedEvidence extends Evidence {
  /** The quote occurs in the named source (after whitespace/quote normalisation). */
  found: boolean;
}

export interface VerifiedField {
  value: string | null;
  evidence: VerifiedEvidence[];
  verification: Verification;
}

export interface VerifiedAmount {
  amount: string | null;
  currency: string | null;
  evidence: VerifiedEvidence[];
  verification: Verification;
}

export interface Finding {
  kind: "INCONSISTENCY" | "ANOMALY" | "SECURITY";
  /** Set for rule findings; model findings have none. */
  code: string | null;
  description: string;
  severity: Severity;
  evidence: VerifiedEvidence[];
  source: "MODEL" | "RULES";
  verification: Verification;
}

export interface MissingItem {
  code: string | null;
  item: string;
  reason: string;
  source: "MODEL" | "RULES";
}

export interface GuardrailEvent {
  field: "summary" | "recommendation" | "draftResponse" | "findings";
  rule: "DECISION_OR_COVERAGE_STATEMENT" | "UNTRUSTED_CONTACT_DATA";
  /** The removed text, shortened. Kept so the reviewer sees what was taken out. */
  excerpt: string;
}

export interface PolicyFacts {
  policyNumber: string;
  productType: string | null;
  validFrom: string | null;
  validUntil: string | null;
  status: string;
  /** From master data, never from the model. */
  incidentWithinPeriod: boolean | null;
}

export interface ClaimAnalysis {
  schemaVersion: 2;
  promptVersion: string;
  claimType: string;
  summary: string;
  extraction: Record<ExtractionField, VerifiedField> & { claimedAmount: VerifiedAmount };
  lineItems: (ModelAnalysis["lineItems"][number] & { evidence: VerifiedEvidence[]; verification: Verification })[];
  documents: (ModelAnalysis["documents"][number] & { filename: string | null; dateVerification: Verification })[];
  skippedDocuments: { documentId: string; filename: string; reason: string }[];
  missingInformation: MissingItem[];
  findings: Finding[];
  recommendation: {
    action: RecommendedAction;
    modelAction: RecommendedAction;
    rationale: string;
    /** Why rules raised the model's recommendation, if they did. */
    ruleReasons: string[];
  };
  draftResponse: string;
  /** Invoice and quote checks (src/ai/analysis/invoice-audit.ts); absent in analyses stored before. */
  invoiceAudit?: InvoiceAudit;
  guardrail: { events: GuardrailEvent[] };
  policy: PolicyFacts | null;
  quality: {
    extractedValues: number;
    verifiedValues: number;
    /** Read from an image: the quote cannot be checked against a text layer. */
    imageSourceValues: number;
    unverifiedOrMismatched: number;
    documentsAnalyzed: number;
    imagesAnalyzed: number;
    inputTruncated: boolean;
  };
}

/** True for a stored run in the v2 format; earlier runs keep their v1 shape. */
export function isClaimAnalysisV2(output: unknown): output is ClaimAnalysis {
  return typeof output === "object" && output !== null && (output as { schemaVersion?: unknown }).schemaVersion === 2;
}

/**
 * The provider-facing JSON Schema (OpenAI Structured Outputs, strict mode):
 * every property required, no additional properties, nullable written as a
 * type union. Kept by hand next to the zod schema rather than generated, so
 * it never contains a keyword strict mode rejects; a unit test checks the
 * two agree on property names (src/ai/analysis/schema.test.ts).
 */
const jsonEvidence = {
  type: "object",
  additionalProperties: false,
  required: ["source", "documentId", "quote"],
  properties: {
    source: { type: "string", enum: ["CLAIM_FORM", "DOCUMENT"] },
    documentId: { type: ["string", "null"] },
    quote: { type: "string" },
  },
} as const;

const jsonField = {
  type: "object",
  additionalProperties: false,
  required: ["value", "evidence"],
  properties: { value: { type: ["string", "null"] }, evidence: { type: "array", items: jsonEvidence } },
} as const;

export const MODEL_ANALYSIS_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["claimType", "summary", "extraction", "lineItems", "documents", "missingInformation", "findings", "recommendation", "draftResponse"],
  properties: {
    claimType: { type: "string" },
    summary: { type: "string" },
    extraction: {
      type: "object",
      additionalProperties: false,
      required: [...EXTRACTION_FIELDS, "claimedAmount"],
      properties: {
        ...Object.fromEntries(EXTRACTION_FIELDS.map((f) => [f, jsonField])),
        claimedAmount: {
          type: "object",
          additionalProperties: false,
          required: ["amount", "currency", "evidence"],
          properties: {
            amount: { type: ["string", "null"] },
            currency: { type: ["string", "null"] },
            evidence: { type: "array", items: jsonEvidence },
          },
        },
      },
    },
    lineItems: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["description", "amount", "currency", "documentId", "evidence", "quantity", "unit", "unitPrice", "vatRate"],
        properties: {
          description: { type: "string" },
          amount: { type: "string" },
          currency: { type: "string" },
          documentId: { type: ["string", "null"] },
          evidence: { type: "array", items: jsonEvidence },
          quantity: { type: "string" },
          unit: { type: "string" },
          unitPrice: { type: "string" },
          vatRate: { type: "string" },
        },
      },
    },
    documents: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["documentId", "documentType", "documentDate", "readable", "summary", "invoice"],
        properties: {
          documentId: { type: "string" },
          documentType: { type: "string", enum: [...DOCUMENT_TYPES] },
          documentDate: { type: ["string", "null"] },
          readable: { type: "boolean" },
          summary: { type: "string" },
          invoice: {
            type: "object",
            additionalProperties: false,
            required: ["number", "issuerUid", "iban", "netTotal", "vatRate", "vatAmount", "grossTotal"],
            properties: {
              number: { type: "string" },
              issuerUid: { type: "string" },
              iban: { type: "string" },
              netTotal: { type: "string" },
              vatRate: { type: "string" },
              vatAmount: { type: "string" },
              grossTotal: { type: "string" },
            },
          },
        },
      },
    },
    missingInformation: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["item", "reason"],
        properties: { item: { type: "string" }, reason: { type: "string" } },
      },
    },
    findings: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["kind", "description", "severity", "evidence"],
        properties: {
          kind: { type: "string", enum: ["INCONSISTENCY", "ANOMALY"] },
          description: { type: "string" },
          severity: { type: "string", enum: [...SEVERITIES] },
          evidence: { type: "array", items: jsonEvidence },
        },
      },
    },
    recommendation: {
      type: "object",
      additionalProperties: false,
      required: ["action", "rationale"],
      properties: {
        action: { type: "string", enum: [...RECOMMENDED_ACTIONS] },
        rationale: { type: "string" },
      },
    },
    draftResponse: { type: "string" },
  },
} as const;
