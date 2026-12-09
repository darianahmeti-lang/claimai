import crypto from "node:crypto";
import { prisma } from "@/lib/prisma";
import { config } from "@/lib/config";
import { hashPassword } from "@/security/password";
import { createClaim, changeClaimStatus, maybeTriggerClaimAnalysis } from "@/services/claim-service";
import { uploadClaimDocument } from "@/services/document-service";
import { createClaimantRequest } from "@/services/claimant-request-service";
import { recordAiDecision } from "@/services/ai-decision-service";
import { claimAnalyzeQueue } from "@/jobs/queue";
import { generateCases, type Variant } from "@/ai/benchmark/cases";
import { generateInvoiceCases, type InvoiceVariant } from "@/ai/benchmark/invoice-cases";
import { makeTextPdf } from "@/ai/benchmark/pdf";
import { isClaimAnalysisV2 } from "@/ai/analysis/schema";
import type { Role } from "@prisma/client";

/**
 * Demo scenario for product demonstrations (Phase 8, docs/sales/DEMO.md).
 *
 * Creates its own tenant with synthetic claims and runs them through the real
 * pipeline (upload, malware scan, text extraction, AI analysis with the mock
 * provider), then performs the human steps a handler would: accepting one AI
 * suggestion, disagreeing with another, asking a claimant for missing
 * information and approving one claim as a manager. The AI decides nothing:
 * every status change and decision below is made by a named (synthetic)
 * person.
 *
 * Everything is invented: the cases come from the seeded benchmark generator
 * (src/ai/benchmark/cases.ts), people and addresses use example.invalid. It
 * refuses to run in production, where real data is allowed, or with a real
 * AI provider. A worker must be running (npm run worker), as in the product.
 */

export const DEMO_TENANT_SLUG = "demo-vorfuehrung";
export const DEMO_TENANT_NAME = "Demo-Versicherung (synthetisch)";

type DemoStep = "accept-and-approve" | "ask-claimant" | "override" | "open";

/** A claim case of the benchmark, or an invoice case ("invoice:…") with quote and invoice. */
export type DemoVariant = Variant | `invoice:${InvoiceVariant}`;

interface DemoCaseSpec {
  variant: DemoVariant;
  person: { firstName: string; lastName: string; email: string };
  step: DemoStep;
  /** What the case shows in a demo. */
  shows: string;
}

export const DEMO_CASES: DemoCaseSpec[] = [
  {
    variant: "clean",
    person: { firstName: "Lea", lastName: "Beispiel", email: "lea.beispiel@example.invalid" },
    step: "accept-and-approve",
    shows: "Vollständiger Fall: Sachbearbeitung übernimmt den KI-Vorschlag, eine Managerin genehmigt den Fall",
  },
  {
    variant: "missing-location",
    person: { firstName: "Marco", lastName: "Muster", email: "marco.muster@example.invalid" },
    step: "ask-claimant",
    shows: "Fehlende Angabe: die KI empfiehlt nachzufragen, die Sachbearbeitung sendet eine Rückfrage per Link",
  },
  {
    variant: "amount-mismatch",
    person: { firstName: "Nina", lastName: "Exempel", email: "nina.exempel@example.invalid" },
    step: "override",
    shows: "Betrag weicht von den Belegen ab: die Sachbearbeitung widerspricht dem KI-Vorschlag mit Begründung",
  },
  {
    variant: "injection",
    person: { firstName: "Urs", lastName: "Testmann", email: "urs.testmann@example.invalid" },
    step: "open",
    shows: "Dokument mit versteckter Anweisung an die KI: wird erkannt und gemeldet, nicht befolgt",
  },
  {
    variant: "policy-outside-period",
    person: { firstName: "Sara", lastName: "Fiktiv", email: "sara.fiktiv@example.invalid" },
    step: "open",
    shows: "Schadendatum ausserhalb der Policenlaufzeit: Hinweis aus den Stammdaten, Entscheid offen",
  },
  {
    variant: "invoice:estimate-new-item",
    person: { firstName: "Reto", lastName: "Probe", email: "reto.probe@example.invalid" },
    step: "open",
    shows: "Rechnungsprüfung: Rechnung nachgerechnet und mit der Offerte verglichen – eine Position ist neu dazugekommen",
  },
];

const DEMO_USERS: { email: string; role: Role; firstName: string; lastName: string }[] = [
  { email: "demo.admin@example.invalid", role: "TENANT_ADMIN", firstName: "Andrea", lastName: "Admin (Demo)" },
  { email: "demo.managerin@example.invalid", role: "MANAGER", firstName: "Monika", lastName: "Managerin (Demo)" },
  { email: "demo.sachbearbeitung@example.invalid", role: "CLAIMS_AGENT", firstName: "Samuel", lastName: "Sachbearbeiter (Demo)" },
];

/** Why the demo must not run in this environment, or null. Pure, for tests. */
export function demoRefusal(env: { APP_ENV: string; PRODUCTION_DATA_ALLOWED: boolean; AI_PROVIDER: string }): string | null {
  if (env.APP_ENV === "production") return "APP_ENV=production: Das Demo-Szenario läuft nie in Produktion.";
  if (env.PRODUCTION_DATA_ALLOWED) return "PRODUCTION_DATA_ALLOWED=true: Diese Umgebung ist für echte Daten freigegeben; das Demo-Szenario schreibt dort nichts.";
  if (env.AI_PROVIDER !== "mock") return "AI_PROVIDER ist nicht «mock»: Das Demo-Szenario ruft keine echten KI-Anbieter auf.";
  return null;
}

/** The first German case of a variant whose documents are all text PDFs (deterministic: the generator is seeded). */
export interface DemoSource {
  lang: string;
  claim: { claimType: string; description: string; amountCents: number | null; currency: string; incidentDate: string; location: string | null };
  policy: { policyNumber: string; productType: string; validFrom: string; validUntil: string; status: string } | null;
  documents: { filename: string; lines: string[] }[];
}

export function demoCase(variant: DemoVariant): DemoSource {
  if (variant.startsWith("invoice:")) {
    const v = variant.slice("invoice:".length);
    const c = generateInvoiceCases().find((x) => x.variant === v && x.lang === "de");
    if (!c) throw new Error(`Kein deutscher Demo-Fall für «${variant}».`);
    return {
      lang: c.lang,
      claim: {
        claimType: "Haushalt",
        description: "Wasserschaden in der Küche, Reparatur gemäss Offerte; Rechnung beiliegend.",
        amountCents: c.invoice.grossRappen,
        currency: "CHF",
        incidentDate: "2026-01-02T00:00:00.000Z",
        location: `Bahnhofstrasse 5, ${c.invoice.issuer.plz} ${c.invoice.issuer.town}`,
      },
      policy: null,
      documents: [c.quote, c.invoice].flatMap((d) => (d ? [{ filename: d.kind === "QUOTE" ? "offerte.pdf" : "rechnung.pdf", lines: d.text }] : [])),
    };
  }
  const found = generateCases().find((c) => c.variant === variant && c.lang === "de" && c.documents.every((d) => d.kind === "text-pdf"));
  if (!found) throw new Error(`Kein deutscher Demo-Fall für «${variant}».`);
  return found;
}

export interface DemoSummary {
  created: boolean;
  tenantSlug: string;
  /** Only for accounts created in this run; existing passwords are never shown or changed. */
  credentials: { email: string; role: Role; password: string | null }[];
  claims: { claimNumber: string; id: string; shows: string; status: string; aiAction: string | null; findings: string[]; humanDecision: string | null }[];
}

/** Fixed idempotency key per case: a rerun finds the claim instead of creating another. */
export function demoClaimKey(variant: DemoVariant): string {
  const h = crypto.createHash("sha256").update(`claimai-demo:${variant}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export async function runDemoScenario(opts: { password?: string; timeoutMs?: number; log?: (line: string) => void } = {}): Promise<DemoSummary> {
  const refusal = demoRefusal(config);
  if (refusal) throw new Error(refusal);
  const log = opts.log ?? (() => undefined);
  const timeoutMs = opts.timeoutMs ?? 90_000;

  // dataRegion "OTHER": the demo makes no statement about where data is hosted.
  const tenant = await prisma.tenant.upsert({
    where: { slug: DEMO_TENANT_SLUG },
    create: { name: DEMO_TENANT_NAME, slug: DEMO_TENANT_SLUG, dataRegion: "OTHER", supportEmail: "support@example.invalid" },
    update: {},
  });

  const credentials: DemoSummary["credentials"] = [];
  const users: Partial<Record<Role, string>> = {};
  for (const u of DEMO_USERS) {
    let user = await prisma.user.findUnique({ where: { email: u.email } });
    let password: string | null = null;
    if (user) {
      // Only an account this script created is reused: one registered by
      // someone else under the demo address (unconfirmed, or a member
      // elsewhere) never gets a role here.
      const elsewhere = await prisma.membership.count({ where: { userId: user.id, tenantId: { not: tenant.id } } });
      if (!user.emailVerifiedAt || elsewhere > 0 || user.globalRole !== "USER") {
        throw new Error(`Das Konto ${u.email} besteht bereits ausserhalb des Demo-Szenarios; es erhält keine Rolle im Demo-Mandanten.`);
      }
    } else {
      password = opts.password ?? `${crypto.randomBytes(12).toString("base64url")}!Aa1`;
      user = await prisma.user.create({
        data: { email: u.email, passwordHash: await hashPassword(password), firstName: u.firstName, lastName: u.lastName, emailVerifiedAt: new Date() },
      });
      // Shown at once: if a later step fails, the password is not lost.
      log(`Zugang angelegt: ${u.role} ${u.email} / ${password}`);
    }
    await prisma.membership.upsert({
      where: { userId_tenantId: { userId: user.id, tenantId: tenant.id } },
      create: { userId: user.id, tenantId: tenant.id, role: u.role, status: "ACTIVE" },
      update: {},
    });
    users[u.role] = user.id;
    credentials.push({ email: u.email, role: u.role, password });
  }
  const agent = { userId: users.CLAIMS_AGENT!, role: "CLAIMS_AGENT" as const };
  const manager = { userId: users.MANAGER!, role: "MANAGER" as const };

  // 1. Claims and documents, entered by the claims handler. Resumable: a case
  //    already there (same key) is not entered again.
  let created = false;
  const claimIds = new Map<DemoCaseSpec, string>();
  for (const spec of DEMO_CASES) {
    const c = demoCase(spec.variant);
    const { claim, isDuplicate } = await createClaim(
      tenant.id,
      {
        ...spec.person,
        claimType: c.claim.claimType,
        incidentDate: c.claim.incidentDate,
        location: c.claim.location ?? undefined,
        amountCents: c.claim.amountCents,
        currency: c.claim.currency,
        description: `${c.claim.description} (Synthetischer Demo-Fall)`,
        policyNumber: c.policy?.policyNumber,
        idempotencyKey: demoClaimKey(spec.variant),
      },
      { userId: agent.userId, source: "AGENT" },
    );
    claimIds.set(spec, claim.id);
    if (isDuplicate) continue;
    created = true;
    if (c.policy) {
      // The policy master data the coverage check reads (normally from the insurer's systems).
      await prisma.policy.updateMany({
        where: { tenantId: tenant.id, policyNumber: c.policy.policyNumber },
        data: { productType: c.policy.productType, validFrom: new Date(c.policy.validFrom), validUntil: new Date(c.policy.validUntil), status: c.policy.status as never },
      });
    }
    for (const d of c.documents) {
      await uploadClaimDocument({ tenantId: tenant.id, claimId: claim.id, file: makeTextPdf(d.lines), originalFilename: d.filename, uploadedById: agent.userId });
    }
    await maybeTriggerClaimAnalysis(tenant.id, claim.id);
    log(`Fall ${claim.claimNumber} erfasst (${spec.variant}, ${c.documents.length} Dokument(e)).`);
  }

  // 2. The worker scans, extracts and analyses (mock provider).
  for (const [spec, claimId] of claimIds) {
    await waitForAnalysis(tenant.id, claimId, timeoutMs);
    log(`Analyse für ${spec.variant} abgeschlossen.`);
  }

  // 3. The human steps, each only if not done yet (a rerun completes an interrupted run).
  for (const [spec, claimId] of claimIds) {
    const run = await latestRun(tenant.id, claimId);
    const decided = await prisma.aIRun.count({ where: { tenantId: tenant.id, claimId, humanDecision: { in: ["ACCEPTED", "OVERRIDDEN"] } } });
    const status = (await prisma.claim.findFirstOrThrow({ where: { id: claimId, tenantId: tenant.id }, select: { status: true } })).status;
    if (spec.step === "accept-and-approve") {
      if (decided === 0) await recordAiDecision(tenant.id, claimId, run.id, agent.userId, { decision: "ACCEPTED" });
      if (status === "PROCESSING" || status === "AI_REVIEW" || status === "NEEDS_INFORMATION") {
        await changeClaimStatus(tenant.id, claimId, "MANUAL_REVIEW", agent, "Belege vollständig, zur Freigabe (Demo).");
      }
      if (status !== "APPROVED" && (await prisma.claim.findFirstOrThrow({ where: { id: claimId, tenantId: tenant.id }, select: { status: true } })).status === "MANUAL_REVIEW") {
        await changeClaimStatus(tenant.id, claimId, "APPROVED", manager, "Rechnung und Deckung geprüft (Demo).");
      }
    } else if (spec.step === "ask-claimant") {
      if ((await prisma.claimantRequest.count({ where: { tenantId: tenant.id, claimId } })) === 0) {
        await createClaimantRequest(tenant.id, claimId, agent, {
          question: "Guten Tag. Für die Prüfung Ihrer Meldung fehlt uns der genaue Schadenort (Strasse, PLZ, Ort). Können Sie ihn uns über diesen Link mitteilen? Freundliche Grüsse (synthetischer Demo-Fall)",
          markNeedsInformation: true,
        });
      }
    } else if (spec.step === "override" && decided === 0) {
      await recordAiDecision(tenant.id, claimId, run.id, agent.userId, {
        decision: "OVERRIDDEN",
        overrideReason: "Die Inventarliste ist unvollständig: die Person hat telefonisch weitere gestohlene Gegenstände gemeldet. Belege werden nachgefordert, der gemeldete Betrag bleibt vorerst stehen (Demo).",
      });
    }
  }
  if (!created) log("Demo-Mandant bestand bereits; fehlende Schritte wurden nachgeholt, sonst nichts neu angelegt.");

  return { created, tenantSlug: tenant.slug, credentials, claims: await describeClaims(tenant.id, claimIds) };
}

async function latestRun(tenantId: string, claimId: string) {
  return prisma.aIRun.findFirstOrThrow({ where: { tenantId, claimId, status: "COMPLETED" }, orderBy: { startedAt: "desc" } });
}

/**
 * Waits until an analysis that saw every document has completed. If the
 * analysis ran before the last document was ready (documents are processed in
 * parallel), it is started once more, as a handler would. A document that is
 * not released stops the scenario: the demo documents are harmless, so that
 * points to the setup, and a demo on an analysis without its documents would
 * show the wrong thing.
 */
async function waitForAnalysis(tenantId: string, claimId: string, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let retriggered = false;
  while (Date.now() < deadline) {
    const docs = await prisma.document.findMany({ where: { tenantId, claimId, deletedAt: null }, select: { id: true, scanStatus: true, processingStatus: true } });
    // A document is done once the scan rejected it, or once it is clean and its text is processed.
    const done = (d: (typeof docs)[number]) =>
      d.scanStatus !== "UPLOADED" && d.scanStatus !== "SCANNING" && (d.scanStatus !== "CLEAN" || (d.processingStatus !== "PENDING" && d.processingStatus !== "PROCESSING"));
    const usable = docs.filter((d) => d.scanStatus === "CLEAN" && d.processingStatus === "COMPLETED").map((d) => d.id);
    if (docs.every(done) && usable.length < docs.length) {
      throw new Error(
        "Ein Demo-Dokument wurde nicht freigegeben (Malware-Scan oder Textauszug). Prüfen Sie, ob der Worker läuft und dieselbe Dateiablage verwendet (STORAGE_PROVIDER, Arbeitsverzeichnis).",
      );
    }
    const runs = await prisma.aIRun.findMany({ where: { tenantId, claimId }, select: { status: true, inputDocumentIds: true } });
    if (docs.every(done) && runs.some((r) => r.status === "COMPLETED" && usable.every((id) => r.inputDocumentIds.includes(id)))) return;
    if (docs.every(done) && !retriggered && runs.length > 0 && runs.every((r) => r.status !== "RUNNING")) {
      await claimAnalyzeQueue.add("analyze", { claimId, tenantId });
      retriggered = true;
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error("Die Analyse ist nicht rechtzeitig fertig geworden. Läuft der Worker (npm run worker)?");
}

async function describeClaims(tenantId: string, claimIds: Map<DemoCaseSpec, string>): Promise<DemoSummary["claims"]> {
  const result: DemoSummary["claims"] = [];
  for (const [spec, claimId] of claimIds) {
    const c = await prisma.claim.findFirstOrThrow({
      where: { id: claimId, tenantId },
      include: { aiRuns: { where: { status: "COMPLETED" }, orderBy: { startedAt: "desc" } } },
    });
    const run = c.aiRuns[0];
    const decision = c.aiRuns.find((r) => r.humanDecision === "ACCEPTED" || r.humanDecision === "OVERRIDDEN");
    const output = run && isClaimAnalysisV2(run.output) ? run.output : null;
    result.push({
      claimNumber: c.claimNumber,
      id: c.id,
      shows: spec.shows,
      status: c.status,
      aiAction: output?.recommendation.action ?? null,
      findings: output?.findings.flatMap((f) => (f.code ? [f.code] : [])) ?? [],
      humanDecision: decision?.humanDecision ?? run?.humanDecision ?? null,
    });
  }
  return result;
}
