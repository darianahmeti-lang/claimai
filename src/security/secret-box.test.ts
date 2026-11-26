import { describe, it, expect } from "vitest";
import { sealSecret, openSecret } from "@/security/secret-box";

describe("secret box", () => {
  it("opens what it sealed", () => {
    expect(openSecret("sso-client-secret", sealSecret("sso-client-secret", "s3cr3t"))).toBe("s3cr3t");
  });

  it("never produces the same output twice for the same input", () => {
    expect(sealSecret("sso-state", "x")).not.toBe(sealSecret("sso-state", "x"));
  });

  it("refuses a value sealed for another purpose", () => {
    expect(openSecret("sso-state", sealSecret("sso-client-secret", "s3cr3t"))).toBeNull();
  });

  it("refuses a tampered or truncated value instead of throwing", () => {
    const sealed = sealSecret("sso-state", '{"a":1}');
    // Flip one byte in the middle of the decoded value; editing the last
    // base64 characters can hit padding bits and leave the bytes unchanged.
    const bytes = Buffer.from(sealed, "base64url");
    bytes[Math.floor(bytes.length / 2)] ^= 0xff;
    const flipped = bytes.toString("base64url");
    expect(openSecret("sso-state", flipped)).toBeNull();
    expect(openSecret("sso-state", sealed.slice(0, 10))).toBeNull();
    expect(openSecret("sso-state", "not base64 at all ***")).toBeNull();
  });
});
