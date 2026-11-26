import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { UnauthorizedError, ForbiddenError } from "@/server/tenant-context";
import { ProductionGateClosedError } from "@/security/production-gate";
import {
  InvalidClaimTransitionError,
  ClaimTransitionReasonRequiredError,
  ClaimTransitionForbiddenError,
  ClaimTransitionRequiresActionError,
  isDecisionTransition,
  isReopenTransition,
} from "@/domain/claim-workflow";
import { SettlementValidationError } from "@/domain/settlement";
import { MfaRequiredError } from "@/server/mfa-policy";
import { CLAIM_STATUS_LABEL } from "@/domain/claim-status-label";
import { logger } from "@/lib/logger";
import crypto from "node:crypto";

/**
 * Standard API error envelope (spec §94). Never leaks stack traces, DB
 * errors, file paths or secrets to the client (spec §93).
 */
export interface ApiErrorBody {
  error: { code: string; message: string; requestId: string; details?: unknown };
}

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

export function requestId(): string {
  return crypto.randomUUID();
}

/**
 * Settlement rule violations that are about the claim's current state rather
 * than about the amount supplied. Retrying with a different amount cannot
 * fix them, so they are conflicts, not bad input.
 */
const SETTLEMENT_STATE_CODES = new Set([
  "RESERVE_NOT_ALLOWED_IN_STATUS",
  "APPROVED_AMOUNT_NOT_ALLOWED_IN_STATUS",
  "NOT_IN_SETTLEMENT",
  "APPROVED_AMOUNT_MISSING",
]);

const label = (status: keyof typeof CLAIM_STATUS_LABEL) => `«${CLAIM_STATUS_LABEL[status]}»`;

function body(code: string, message: string, reqId: string, details?: unknown): ApiErrorBody {
  return { error: { code, message, requestId: reqId, ...(details === undefined ? {} : { details }) } };
}

/**
 * Translates an error into the response the browser sees.
 *
 * Expected domain errors — a refused permission, a status change the state
 * machine does not allow, a missing justification — are part of normal use
 * and each get their own status code and a German message. Only an error
 * nothing here recognises becomes a 500, and its own message stays in the
 * server log: the response never carries it.
 */
export function toApiResponse(err: unknown, reqId: string = requestId()): NextResponse<ApiErrorBody> {
  if (err instanceof ApiError) {
    return NextResponse.json(body(err.code, err.message, reqId, err.details), { status: err.status });
  }

  if (err instanceof UnauthorizedError) {
    return NextResponse.json(body("UNAUTHORIZED", "Bitte melden Sie sich an.", reqId), { status: 401 });
  }

  if (err instanceof MfaRequiredError) {
    const why =
      err.reason === "ADMIN"
        ? "Für Administratoren ist die Zwei-Faktor-Authentifizierung Pflicht."
        : "Ihr Mandant verlangt die Zwei-Faktor-Authentifizierung.";
    return err.setup
      ? NextResponse.json(body("MFA_SETUP_REQUIRED", `${why} Bitte richten Sie sie unter /mfa/einrichten ein.`, reqId), { status: 403 })
      : NextResponse.json(body("MFA_REQUIRED", `${why} Bitte melden Sie sich erneut mit Ihrem Code an.`, reqId), { status: 403 });
  }

  // Before ForbiddenError: a status the role may not set gets a message
  // saying which decision is reserved, not a generic refusal.
  if (err instanceof ClaimTransitionForbiddenError) {
    logger.warn("Claim status change refused for role", { requestId: reqId, from: err.from, to: err.to });
    const message = isReopenTransition(err.from, err.to)
      ? "Einen abgeschlossenen Fall dürfen nur Manager und Tenant-Admins wiedereröffnen."
      : isDecisionTransition(err.from, err.to)
        ? `Den Status ${label(err.to)} dürfen nur Manager und Tenant-Admins setzen.`
        : "Ihre Rolle darf diesen Statuswechsel nicht vornehmen.";
    return NextResponse.json(body("STATUS_TRANSITION_FORBIDDEN", message, reqId, { from: err.from, to: err.to }), {
      status: 403,
    });
  }

  if (err instanceof ForbiddenError) {
    // The internal message can name roles or say a record belongs to another
    // tenant; it is logged and the user gets the public text instead. A
    // foreign claim and a forbidden action therefore look the same from
    // outside, which is what tenant isolation needs.
    logger.warn("Request refused", { requestId: reqId, internalMessage: err.message });
    return NextResponse.json(body("FORBIDDEN", err.publicMessage ?? "Sie sind für diese Aktion nicht berechtigt.", reqId), {
      status: 403,
    });
  }

  if (err instanceof ProductionGateClosedError) {
    return NextResponse.json(body("PRODUCTION_GATE_CLOSED", err.message, reqId), { status: 403 });
  }

  if (err instanceof InvalidClaimTransitionError) {
    return NextResponse.json(
      body(
        "INVALID_STATUS_TRANSITION",
        `Der Statuswechsel von ${label(err.from)} nach ${label(err.to)} ist nicht zulässig.`,
        reqId,
        { from: err.from, to: err.to },
      ),
      { status: 409 },
    );
  }

  if (err instanceof ClaimTransitionReasonRequiredError) {
    return NextResponse.json(
      body("REASON_REQUIRED", `Für den Statuswechsel nach ${label(err.to)} ist eine Begründung erforderlich.`, reqId, {
        to: err.to,
      }),
      { status: 400 },
    );
  }

  if (err instanceof ClaimTransitionRequiresActionError) {
    const message =
      err.action === "REOPEN"
        ? "Bitte die Aktion REOPEN verwenden, um einen geschlossenen Fall wiederzueröffnen."
        : "Bitte die Aktion MARK_PAID verwenden, um einen Fall als bezahlt zu markieren — sie prüft, ob ein genehmigter Betrag erfasst ist.";
    return NextResponse.json(body(`USE_${err.action}_ACTION`, message, reqId), { status: 400 });
  }

  if (err instanceof SettlementValidationError) {
    // These messages are written for the user already (src/domain/settlement.ts).
    return NextResponse.json(body(err.code, err.message, reqId), {
      status: SETTLEMENT_STATE_CODES.has(err.code) ? 409 : 400,
    });
  }

  if (err instanceof ZodError) {
    return NextResponse.json(body("VALIDATION_ERROR", "Die übermittelten Daten sind ungültig.", reqId, err.flatten()), {
      status: 400,
    });
  }

  // `errorMessage`, not `message`: the logger spreads these fields over its
  // own entry, so a `message` field replaced the "Unhandled API error" label
  // and an unexpected 500 could not be told apart from any other error line.
  logger.error("Unhandled API error", {
    requestId: reqId,
    errorMessage: err instanceof Error ? err.message : String(err),
  });

  return NextResponse.json(body("INTERNAL_ERROR", "Ein interner Fehler ist aufgetreten.", reqId), { status: 500 });
}
