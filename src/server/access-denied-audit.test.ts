import { describe, it, expect, vi, beforeEach } from "vitest";

const recordAuditLog = vi.fn();
vi.mock("@/services/audit-service", () => ({ recordAuditLog }));

const { recordClaimAccessDenied } = await import("@/server/access-denied-audit");
const { ForbiddenError } = await import("@/server/tenant-context");
const { ClaimTransitionForbiddenError, InvalidClaimTransitionError, ClaimTransitionReasonRequiredError } =
  await import("@/domain/claim-workflow");
const { ApiError } = await import("@/lib/api-error");

const ctx = { tenantId: "t1", actorUserId: "u1", claimId: "c1", ip: "203.0.113.7", attemptedAction: "TRANSITION_STATUS" };

beforeEach(() => recordAuditLog.mockClear());

describe("recordClaimAccessDenied", () => {
  it("records a status change the role may not make, with the transition", async () => {
    await recordClaimAccessDenied(ctx, new ClaimTransitionForbiddenError("MANUAL_REVIEW", "APPROVED"));
    expect(recordAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: "t1",
        actorUserId: "u1",
        action: "ACCESS_DENIED",
        targetType: "Claim",
        targetId: "c1",
        ip: "203.0.113.7",
        result: "FAILURE",
        metadata: expect.objectContaining({ attemptedAction: "TRANSITION_STATUS", from: "MANUAL_REVIEW", to: "APPROVED" }),
      }),
    );
  });

  it("records a permission refusal with its internal reason", async () => {
    await recordClaimAccessDenied(ctx, new ForbiddenError("Claim not found in this tenant."));
    expect(recordAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ metadata: expect.objectContaining({ reason: "Claim not found in this tenant." }) }),
    );
  });

  it.each([
    ["an invalid transition", new InvalidClaimTransitionError("NEEDS_INFORMATION", "APPROVED")],
    ["a missing justification", new ClaimTransitionReasonRequiredError("REJECTED")],
    ["bad input", new ApiError(400, "TO_STATUS_REQUIRED", "toStatus ist erforderlich.")],
    ["an unexpected error", new Error("boom")],
  ])("leaves %s out of the audit log", async (_label, err) => {
    await recordClaimAccessDenied(ctx, err);
    expect(recordAuditLog).not.toHaveBeenCalled();
  });

  it("bounds a claim id taken from the URL before storing it", async () => {
    await recordClaimAccessDenied({ ...ctx, claimId: "x".repeat(5000) }, new ForbiddenError());
    expect(recordAuditLog.mock.calls[0][0].targetId).toHaveLength(64);
  });
});
