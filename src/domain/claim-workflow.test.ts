import { describe, it, expect } from "vitest";
import { assertValidTransition, canTransition, InvalidClaimTransitionError, ClaimTransitionReasonRequiredError, isTerminalStatus, isReopenTransition } from "@/domain/claim-workflow";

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
