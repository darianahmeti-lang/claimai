import { describe, it, expect } from "vitest";
import {
  assertValidTransition,
  canTransition,
  InvalidClaimTransitionError,
  ClaimTransitionReasonRequiredError,
  isTerminalStatus,
  isReopenTransition,
  canRoleTransition,
  isDecisionTransition,
  dedicatedActionFor,
  statusChangesAvailableTo,
} from "@/domain/claim-workflow";

describe("claim workflow state machine", () => {
  it("allows the happy path from submission to closure", () => {
    expect(canTransition("DRAFT", "SUBMITTED")).toBe(true);
    expect(canTransition("SUBMITTED", "RECEIVED")).toBe(true);
    expect(canTransition("RECEIVED", "PROCESSING")).toBe(true);
    expect(canTransition("PROCESSING", "AI_REVIEW")).toBe(true);
    expect(canTransition("AI_REVIEW", "MANUAL_REVIEW")).toBe(true);
    expect(canTransition("MANUAL_REVIEW", "APPROVED")).toBe(true);
    expect(canTransition("APPROVED", "CLOSED")).toBe(true);
  });

  it("rejects skipping states", () => {
    expect(canTransition("DRAFT", "APPROVED")).toBe(false);
    expect(canTransition("SUBMITTED", "CLOSED")).toBe(false);
  });

  it("rejects transitions out of terminal states", () => {
    expect(isTerminalStatus("ARCHIVED")).toBe(true);
    expect(canTransition("ARCHIVED", "PROCESSING")).toBe(false);
  });

  it("throws InvalidClaimTransitionError for an illegal transition", () => {
    expect(() => assertValidTransition("DRAFT", "CLOSED")).toThrow(InvalidClaimTransitionError);
  });

  it("requires a reason for NEEDS_INFORMATION / REJECTED / ARCHIVED", () => {
    expect(() => assertValidTransition("PROCESSING", "NEEDS_INFORMATION")).toThrow(ClaimTransitionReasonRequiredError);
    expect(() => assertValidTransition("PROCESSING", "NEEDS_INFORMATION", "missing docs")).not.toThrow();
    expect(() => assertValidTransition("MANUAL_REVIEW", "REJECTED")).toThrow(ClaimTransitionReasonRequiredError);
  });

  it("does not require a reason for APPROVED", () => {
    expect(() => assertValidTransition("MANUAL_REVIEW", "APPROVED")).not.toThrow();
  });
});

describe("reopening a closed claim", () => {
  it("allows CLOSED -> MANUAL_REVIEW and recognises it as a reopen", () => {
    expect(canTransition("CLOSED", "MANUAL_REVIEW")).toBe(true);
    expect(isReopenTransition("CLOSED", "MANUAL_REVIEW")).toBe(true);
  });

  it("keeps ARCHIVED terminal — retention end state, not a handling state", () => {
    expect(isTerminalStatus("ARCHIVED")).toBe(true);
    expect(canTransition("ARCHIVED", "MANUAL_REVIEW")).toBe(false);
    expect(canTransition("CLOSED", "ARCHIVED")).toBe(true);
  });

  it("demands a justification for the reopen", () => {
    expect(() => assertValidTransition("CLOSED", "MANUAL_REVIEW")).toThrow(ClaimTransitionReasonRequiredError);
    expect(() => assertValidTransition("CLOSED", "MANUAL_REVIEW", "Neues Gutachten eingegangen.")).not.toThrow();
  });

  it("does not make every routine hand-off to a human require a reason", () => {
    // The obligation hangs on the CLOSED -> MANUAL_REVIEW pair, not on the
    // MANUAL_REVIEW target, so automated processing is unaffected.
    expect(() => assertValidTransition("PROCESSING", "MANUAL_REVIEW")).not.toThrow();
    expect(() => assertValidTransition("AI_REVIEW", "MANUAL_REVIEW")).not.toThrow();
    expect(() => assertValidTransition("NEEDS_INFORMATION", "MANUAL_REVIEW")).not.toThrow();
    expect(isReopenTransition("AI_REVIEW", "MANUAL_REVIEW")).toBe(false);
  });

  it("does not open a second route out of a closed claim", () => {
    expect(canTransition("CLOSED", "APPROVED")).toBe(false);
    expect(canTransition("CLOSED", "PROCESSING")).toBe(false);
    expect(canTransition("CLOSED", "REJECTED")).toBe(false);
  });
});

describe("who may change a claim's status", () => {
  // Every decision: accepting or declining liability, moving into and through
  // settlement, closing and archiving.
  const decisions = [
    ["MANUAL_REVIEW", "APPROVED"],
    ["MANUAL_REVIEW", "REJECTED"],
    ["APPROVED", "SETTLEMENT"],
    ["SETTLEMENT", "PAID"],
    ["APPROVED", "CLOSED"],
    ["SETTLEMENT", "CLOSED"],
    ["PAID", "CLOSED"],
    ["REJECTED", "CLOSED"],
    ["CLOSED", "ARCHIVED"],
    ["CLOSED", "MANUAL_REVIEW"], // reopen
  ] as const;

  it.each(decisions)("reserves %s -> %s for managers and tenant admins", (from, to) => {
    expect(canRoleTransition("TENANT_ADMIN", from, to)).toBe(true);
    expect(canRoleTransition("MANAGER", from, to)).toBe(true);
    expect(canRoleTransition("CLAIMS_AGENT", from, to)).toBe(false);
  });

  it.each([
    ["RECEIVED", "PROCESSING"],
    ["RECEIVED", "NEEDS_INFORMATION"],
    ["PROCESSING", "MANUAL_REVIEW"],
    ["AI_REVIEW", "MANUAL_REVIEW"],
    ["NEEDS_INFORMATION", "PROCESSING"],
    ["NEEDS_INFORMATION", "MANUAL_REVIEW"],
    ["MANUAL_REVIEW", "NEEDS_INFORMATION"],
  ] as const)("lets a claims agent make the handling step %s -> %s", (from, to) => {
    expect(canRoleTransition("CLAIMS_AGENT", from, to)).toBe(true);
  });

  it("treats MANUAL_REVIEW as handling, except when it reopens a closed claim", () => {
    expect(isDecisionTransition("PROCESSING", "MANUAL_REVIEW")).toBe(false);
    expect(isDecisionTransition("CLOSED", "MANUAL_REVIEW")).toBe(true);
  });

  it("gives read-only and portal roles no status changes at all", () => {
    for (const role of ["AUDITOR", "VIEWER", "CUSTOMER"] as const) {
      expect(canRoleTransition(role, "RECEIVED", "PROCESSING")).toBe(false);
      expect(canRoleTransition(role, "MANUAL_REVIEW", "APPROVED")).toBe(false);
    }
  });
});

describe("transitions owned by a dedicated action", () => {
  it("sends PAID to MARK_PAID, which checks for an approved amount", () => {
    expect(dedicatedActionFor("SETTLEMENT", "PAID")).toBe("MARK_PAID");
  });

  it("sends a reopen to REOPEN, which records a justification and its own audit entry", () => {
    expect(dedicatedActionFor("CLOSED", "MANUAL_REVIEW")).toBe("REOPEN");
  });

  it("leaves every other transition to the plain status change", () => {
    expect(dedicatedActionFor("MANUAL_REVIEW", "APPROVED")).toBeNull();
    expect(dedicatedActionFor("PROCESSING", "MANUAL_REVIEW")).toBeNull();
  });
});

describe("statusChangesAvailableTo — what the claim screen offers", () => {
  it("offers a claims agent only handling steps from manual review", () => {
    expect(statusChangesAvailableTo("CLAIMS_AGENT", "MANUAL_REVIEW")).toEqual(["NEEDS_INFORMATION"]);
  });

  it("offers a manager the decision from manual review", () => {
    expect(statusChangesAvailableTo("MANAGER", "MANUAL_REVIEW")).toEqual(["APPROVED", "REJECTED", "NEEDS_INFORMATION"]);
  });

  it("never offers APPROVED from NEEDS_INFORMATION — the reported case", () => {
    for (const role of ["CLAIMS_AGENT", "MANAGER", "TENANT_ADMIN"] as const) {
      expect(statusChangesAvailableTo(role, "NEEDS_INFORMATION")).not.toContain("APPROVED");
    }
  });

  it("offers PAID and the reopen to nobody as a plain status change", () => {
    expect(statusChangesAvailableTo("MANAGER", "SETTLEMENT")).toEqual(["CLOSED"]);
    expect(statusChangesAvailableTo("MANAGER", "CLOSED")).toEqual(["ARCHIVED"]);
  });

  it("offers a claims agent nothing once the claim has been decided", () => {
    for (const status of ["APPROVED", "SETTLEMENT", "PAID", "REJECTED", "CLOSED", "ARCHIVED"] as const) {
      expect(statusChangesAvailableTo("CLAIMS_AGENT", status)).toEqual([]);
    }
  });
});
