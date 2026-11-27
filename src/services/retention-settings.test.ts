import { describe, it, expect } from "vitest";
import { updateTenantSettingsSchema } from "@/services/tenant-service";
import { registerSchema } from "@/services/auth-service";
import { MIN_RETENTION_DAYS, effectiveRetentionDays } from "@/domain/retention";

describe("retention periods have a floor", () => {
  it.each(["claimRetentionDays", "documentRetentionDays", "auditLogRetentionDays"])("refuses %s below the floor, accepts it at the floor", (field) => {
    expect(updateTenantSettingsSchema.safeParse({ [field]: 1 }).success).toBe(false);
    expect(updateTenantSettingsSchema.safeParse({ [field]: MIN_RETENTION_DAYS - 1 }).success).toBe(false);
    expect(updateTenantSettingsSchema.safeParse({ [field]: MIN_RETENTION_DAYS }).success).toBe(true);
    expect(updateTenantSettingsSchema.safeParse({ [field]: null }).success).toBe(true);
  });

  it("applies the floor to stored values too", () => {
    expect(effectiveRetentionDays(1, 3650)).toBe(MIN_RETENTION_DAYS);
    expect(effectiveRetentionDays(null, 3650)).toBe(3650);
    expect(effectiveRetentionDays(800, 3650)).toBe(800);
  });
});

describe("addresses of anonymised records are reserved", () => {
  it("refuses them for registration", () => {
    const base = { password: "x", firstName: "A", lastName: "B" };
    expect(registerSchema.safeParse({ ...base, email: "geloescht-abc-123@deleted.invalid" }).success).toBe(false);
    expect(registerSchema.safeParse({ ...base, email: "rita@example.ch" }).success).toBe(true);
  });
});
