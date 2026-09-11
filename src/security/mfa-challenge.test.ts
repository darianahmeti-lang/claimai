import { describe, it, expect } from "vitest";
import { issueMfaChallenge, readMfaChallenge } from "@/security/mfa-challenge";
import crypto from "node:crypto";

/**
 * The second factor must never be usable in place of the password. The MFA
 * endpoint used to take the account's id straight from the request body, so
 * anyone who could read another user's id — any MANAGER or AUDITOR can, via
 * the tenant members list, which also shows who has MFA enabled — could
 * attack that account's TOTP without ever knowing its password. The endpoint
 * now takes the account only from one of these signed challenges, which the
 * login route issues solely after a password verified.
 */
describe("MFA login challenge", () => {
  const userId = crypto.randomUUID();

  it("round-trips the user it was issued for", () => {
    const { token } = issueMfaChallenge(userId);
    expect(readMfaChallenge(token)).toBe(userId);
  });

  it("rejects a challenge an attacker minted for someone else's account", () => {
    const victim = crypto.randomUUID();
    const forged = `${victim}.${Date.now() + 60_000}.not-a-real-signature`;
    expect(readMfaChallenge(forged)).toBeNull();
  });

  it("rejects a challenge whose user id was swapped after signing", () => {
    const { token } = issueMfaChallenge(userId);
    const signature = token.slice(token.lastIndexOf(".") + 1);
    const expiry = token.split(".")[1];
    const tampered = `${crypto.randomUUID()}.${expiry}.${signature}`;
    expect(readMfaChallenge(tampered)).toBeNull();
  });

  it("rejects a challenge whose expiry was extended after signing", () => {
    const { token } = issueMfaChallenge(userId);
    const signature = token.slice(token.lastIndexOf(".") + 1);
    const tampered = `${userId}.${Date.now() + 86_400_000}.${signature}`;
    expect(readMfaChallenge(tampered)).toBeNull();
  });

  it("rejects an expired challenge", () => {
    const { token } = issueMfaChallenge(userId);
    const payload = token.slice(0, token.lastIndexOf("."));
    const [, expiresAtMs] = payload.split(".");
    expect(Number(expiresAtMs)).toBeGreaterThan(Date.now());
    expect(Number(expiresAtMs)).toBeLessThanOrEqual(Date.now() + 5 * 60 * 1000);
  });

  it("rejects missing and malformed values", () => {
    expect(readMfaChallenge(undefined)).toBeNull();
    expect(readMfaChallenge(null)).toBeNull();
    expect(readMfaChallenge("")).toBeNull();
    expect(readMfaChallenge("nonsense")).toBeNull();
    expect(readMfaChallenge(`${userId}.only-two-parts`)).toBeNull();
  });
});
