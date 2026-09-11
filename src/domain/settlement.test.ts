import { describe, it, expect } from "vitest";
import {
  assertReserveAllowed,
  assertApprovedAmountAllowed,
  assertPayable,
  netPayableCents,
  SettlementValidationError,
} from "@/domain/settlement";

describe("settlement amounts", () => {
  describe("reserve", () => {
    it("can be held while the claim is still being handled", () => {
      expect(() => assertReserveAllowed("PROCESSING", 500_00)).not.toThrow();
      expect(() => assertReserveAllowed("MANUAL_REVIEW", 500_00)).not.toThrow();
      expect(() => assertReserveAllowed("APPROVED", 500_00)).not.toThrow();
    });

    it("cannot be changed once the claim is finished", () => {
      expect(() => assertReserveAllowed("PAID", 500_00)).toThrow(SettlementValidationError);
      expect(() => assertReserveAllowed("CLOSED", 500_00)).toThrow(SettlementValidationError);
      expect(() => assertReserveAllowed("REJECTED", 500_00)).toThrow(SettlementValidationError);
    });

    it("rejects negative, fractional and absurd amounts", () => {
      expect(() => assertReserveAllowed("PROCESSING", -1)).toThrow(SettlementValidationError);
      expect(() => assertReserveAllowed("PROCESSING", 10.5)).toThrow(SettlementValidationError);
      expect(() => assertReserveAllowed("PROCESSING", 1_000_000_000_01)).toThrow(SettlementValidationError);
    });
  });

  describe("approved amount", () => {
    it("is only recordable once the claim is approved", () => {
      expect(() => assertApprovedAmountAllowed("APPROVED", 1_000_00, null)).not.toThrow();
      expect(() => assertApprovedAmountAllowed("SETTLEMENT", 1_000_00, null)).not.toThrow();
      expect(() => assertApprovedAmountAllowed("MANUAL_REVIEW", 1_000_00, null)).toThrow(SettlementValidationError);
      expect(() => assertApprovedAmountAllowed("PROCESSING", 1_000_00, null)).toThrow(SettlementValidationError);
    });

    it("accepts zero — a claim fully absorbed by the excess is still approved", () => {
      expect(() => assertApprovedAmountAllowed("APPROVED", 0, 0)).not.toThrow();
    });

    it("refuses an excess larger than the approved amount", () => {
      expect(() => assertApprovedAmountAllowed("APPROVED", 500_00, 800_00)).toThrow(SettlementValidationError);
      expect(() => assertApprovedAmountAllowed("APPROVED", 500_00, 500_00)).not.toThrow();
    });

    it("refuses a negative excess", () => {
      expect(() => assertApprovedAmountAllowed("APPROVED", 500_00, -1)).toThrow(SettlementValidationError);
    });
  });

  describe("marking paid", () => {
    it("requires the claim to be in settlement", () => {
      expect(() => assertPayable("SETTLEMENT", 100_00)).not.toThrow();
      expect(() => assertPayable("APPROVED", 100_00)).toThrow(SettlementValidationError);
      expect(() => assertPayable("MANUAL_REVIEW", 100_00)).toThrow(SettlementValidationError);
    });

    it("requires an agreed amount to exist first", () => {
      expect(() => assertPayable("SETTLEMENT", null)).toThrow(SettlementValidationError);
      expect(() => assertPayable("SETTLEMENT", undefined)).toThrow(SettlementValidationError);
      // Zero is a recorded decision, not a missing one.
      expect(() => assertPayable("SETTLEMENT", 0)).not.toThrow();
    });
  });

  describe("net payable", () => {
    it("subtracts the excess", () => {
      expect(netPayableCents(1_000_00, 200_00)).toBe(800_00);
      expect(netPayableCents(1_000_00, null)).toBe(1_000_00);
    });

    it("never goes below zero", () => {
      expect(netPayableCents(100_00, 500_00)).toBe(0);
    });

    it("is unknown when nothing was approved", () => {
      expect(netPayableCents(null, 200_00)).toBeNull();
    });
  });
});
