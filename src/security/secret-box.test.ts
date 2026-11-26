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
    const flipped = sealed.slice(0, -2) + (sealed.endsWith("A") ? "BB" : "AA");
    expect(openSecret("sso-state", flipped)).toBeNull();
    expect(openSecret("sso-state", sealed.slice(0, 10))).toBeNull();
    expect(openSecret("sso-state", "not base64 at all ***")).toBeNull();
  });
});
