import { describe, it, expect, vi, beforeEach } from "vitest";

const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
vi.mock("@/lib/logger", () => ({ logger }));

const { toApiResponse, ApiError } = await import("@/lib/api-error");
const { UnauthorizedError, ForbiddenError } = await import("@/server/tenant-context");
const {
  InvalidClaimTransitionError,
  ClaimTransitionReasonRequiredError,
  ClaimTransitionForbiddenError,
  ClaimTransitionRequiresActionError,
} = await import("@/domain/claim-workflow");
const { SettlementValidationError } = await import("@/domain/settlement");
const { MfaRequiredError } = await import("@/server/mfa-policy");

/**
 * Expected domain errors used to fall through to the generic handler and
 * reach the browser as HTTP 500 "Ein interner Fehler ist aufgetreten." —
 * including an ordinary refused status change. Each now has its own status
 * code, a stable error code and a German message.
 */

async function render(err: unknown) {
  const res = toApiResponse(err, "req-test");
  const json = (await res.json()) as { error: { code: string; message: string; requestId: string; details?: unknown } };
  return { status: res.status, ...json.error, raw: JSON.stringify(json) };
}

beforeEach(() => {
  Object.values(logger).forEach((fn) => fn.mockClear());
});

describe("claim workflow errors", () => {
  it("answers an invalid status transition with 409, naming both statuses in German", async () => {
    const r = await render(new InvalidClaimTransitionError("NEEDS_INFORMATION", "APPROVED"));
    expect(r.status).toBe(409);
    expect(r.code).toBe("INVALID_STATUS_TRANSITION");
    expect(r.message).toBe("Der Statuswechsel von «Info benötigt» nach «Genehmigt» ist nicht zulässig.");
    expect(r.details).toEqual({ from: "NEEDS_INFORMATION", to: "APPROVED" });
  });

  it("answers a missing justification with 400", async () => {
    const r = await render(new ClaimTransitionReasonRequiredError("REJECTED"));
    expect(r.status).toBe(400);
    expect(r.code).toBe("REASON_REQUIRED");
    expect(r.message).toContain("«Abgelehnt»");
    expect(r.message).toContain("Begründung erforderlich");
  });

  it("answers a status the role may not set with 403, saying who may", async () => {
    const r = await render(new ClaimTransitionForbiddenError("MANUAL_REVIEW", "APPROVED"));
    expect(r.status).toBe(403);
    expect(r.code).toBe("STATUS_TRANSITION_FORBIDDEN");
    expect(r.message).toBe("Den Status «Genehmigt» dürfen nur Manager und Tenant-Admins setzen.");
  });

  it("words a refused reopen as a reopen", async () => {
    const r = await render(new ClaimTransitionForbiddenError("CLOSED", "MANUAL_REVIEW"));
    expect(r.status).toBe(403);
    expect(r.message).toContain("wiedereröffnen");
  });

  it("sends PAID and a reopen to their own actions with 400", async () => {
    const paid = await render(new ClaimTransitionRequiresActionError("MARK_PAID", "SETTLEMENT", "PAID"));
    expect(paid.status).toBe(400);
    expect(paid.code).toBe("USE_MARK_PAID_ACTION");

    const reopen = await render(new ClaimTransitionRequiresActionError("REOPEN", "CLOSED", "MANUAL_REVIEW"));
    expect(reopen.status).toBe(400);
    expect(reopen.code).toBe("USE_REOPEN_ACTION");
  });
});

describe("settlement errors", () => {
  it("answers a rule about the claim's state with 409", async () => {
    const r = await render(
      new SettlementValidationError("APPROVED_AMOUNT_NOT_ALLOWED_IN_STATUS", "Ein Betrag kann erst nach der Genehmigung erfasst werden."),
    );
    expect(r.status).toBe(409);
    expect(r.code).toBe("APPROVED_AMOUNT_NOT_ALLOWED_IN_STATUS");
    expect(r.message).toBe("Ein Betrag kann erst nach der Genehmigung erfasst werden.");
  });

  it("answers an invalid amount with 400", async () => {
    const r = await render(new SettlementValidationError("AMOUNT_NEGATIVE", "Der Betrag darf nicht negativ sein."));
    expect(r.status).toBe(400);
    expect(r.code).toBe("AMOUNT_NEGATIVE");
  });
});

describe("authentication and authorisation", () => {
  it("answers a missing session with 401 in German", async () => {
    const r = await render(new UnauthorizedError());
    expect(r.status).toBe(401);
    expect(r.code).toBe("UNAUTHORIZED");
    expect(r.message).toBe("Bitte melden Sie sich an.");
  });

  it("never sends the internal reason of a refusal, only logs it", async () => {
    const r = await render(new ForbiddenError("Claim not found in this tenant."));
    expect(r.status).toBe(403);
    expect(r.code).toBe("FORBIDDEN");
    expect(r.message).toBe("Sie sind für diese Aktion nicht berechtigt.");
    // A foreign claim must look the same as a forbidden action from outside.
    expect(r.raw).not.toContain("tenant");
    expect(logger.warn).toHaveBeenCalledWith(
      "Request refused",
      expect.objectContaining({ internalMessage: "Claim not found in this tenant." }),
    );
  });

  it("shows the German public message when the refusal carries one", async () => {
    const r = await render(
      new ForbiddenError("Approving a settlement amount requires one of: TENANT_ADMIN, MANAGER", "Die Genehmigung ist Managern vorbehalten."),
    );
    expect(r.message).toBe("Die Genehmigung ist Managern vorbehalten.");
    expect(r.raw).not.toContain("TENANT_ADMIN");
  });
});

describe("second factor", () => {
  it("sends an account without MFA to set it up, saying why", async () => {
    const r = await render(new MfaRequiredError(true, "ADMIN"));
    expect(r.status).toBe(403);
    expect(r.code).toBe("MFA_SETUP_REQUIRED");
    expect(r.message).toContain("Administratoren");
    expect(r.message).toContain("/mfa/einrichten");
  });

  it("asks an account that has MFA to sign in again with the code", async () => {
    const r = await render(new MfaRequiredError(false, "TENANT_POLICY"));
    expect(r.status).toBe(403);
    expect(r.code).toBe("MFA_REQUIRED");
    expect(r.message).toContain("Mandant");
  });
});

describe("unexpected errors", () => {
  it("still answer 500 — without the error's message or stack", async () => {
    const err = new Error("connect ECONNREFUSED 10.0.3.7:5432 password=hunter2");
    const r = await render(err);
    expect(r.status).toBe(500);
    expect(r.code).toBe("INTERNAL_ERROR");
    expect(r.message).toBe("Ein interner Fehler ist aufgetreten.");
    expect(r.raw).not.toContain("ECONNREFUSED");
    expect(r.raw).not.toContain("hunter2");
    expect(r.raw).not.toContain(err.stack!.split("\n")[1].trim());
    // Logged under its own label, with the cause kept for the operator.
    expect(logger.error).toHaveBeenCalledWith(
      "Unhandled API error",
      expect.objectContaining({ requestId: "req-test", errorMessage: err.message }),
    );
  });

  it("returns the request id so support can find the log line", async () => {
    const r = await render(new Error("boom"));
    expect(r.requestId).toBe("req-test");
  });

  it("keeps explicit ApiErrors as they are", async () => {
    const r = await render(new ApiError(400, "TO_STATUS_REQUIRED", "toStatus ist erforderlich."));
    expect(r.status).toBe(400);
    expect(r.code).toBe("TO_STATUS_REQUIRED");
  });
});
