import { describe, it, expect } from "vitest";
import { assertValidTransition, canTransition, InvalidClaimTransitionError, ClaimTransitionReasonRequiredError, isTerminalStatus } from "@/domain/claim-workflow";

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
