import { describe, it, expect } from "vitest";
import { hashPassword, verifyPassword, validatePasswordStrength, hashToken, generateSecureToken } from "@/security/password";

describe("password security", () => {
  it("hashes and verifies a password correctly", async () => {
    const hash = await hashPassword("a-reasonably-long-passphrase-123");
    expect(hash).not.toContain("a-reasonably-long-passphrase-123");
    expect(await verifyPassword(hash, "a-reasonably-long-passphrase-123")).toBe(true);
    expect(await verifyPassword(hash, "wrong-password")).toBe(false);
  });

  it("rejects short passwords", () => {
    expect(validatePasswordStrength("short1").valid).toBe(false);
  });

  it("rejects common passwords", () => {
    expect(validatePasswordStrength("password1").valid).toBe(false);
  });

  it("accepts a reasonable passphrase", () => {
    expect(validatePasswordStrength("correct horse battery staple 42").valid).toBe(true);
  });

  it("produces deterministic token hashes and unique random tokens", () => {
    const t1 = generateSecureToken();
    const t2 = generateSecureToken();
    expect(t1).not.toEqual(t2);
    expect(hashToken(t1)).toEqual(hashToken(t1));
    expect(hashToken(t1)).not.toEqual(hashToken(t2));
  });
});
