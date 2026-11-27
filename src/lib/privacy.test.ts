import { describe, it, expect } from "vitest";
import { maskEmail, maskEmailsInText, fileKind, anonymisedEmail } from "@/lib/privacy";

describe("privacy helpers", () => {
  it("masks an e-mail address down to its first letter and domain", () => {
    expect(maskEmail("rita.rueckfrage@example.ch")).toBe("r***@example.ch");
    expect(maskEmail("")).toBe("");
    expect(maskEmail(null)).toBe("");
    expect(maskEmail("keine-adresse")).toBe("***");
  });

  it("masks every address inside an error text", () => {
    expect(maskEmailsInText("550 5.1.1 <rita.r@example.ch>: Recipient address rejected; cc bob@kunde.ch")).toBe(
      "550 5.1.1 <r***@example.ch>: Recipient address rejected; cc b***@kunde.ch",
    );
  });

  it("logs a file's type, never its name", () => {
    expect(fileKind("Arztbericht_Max_Muster.PDF")).toBe("pdf");
    expect(fileKind("ohne-endung")).toBe("unknown");
    expect(fileKind(".bashrc")).toBe("unknown");
  });

  it("builds a unique, undeliverable placeholder address", () => {
    expect(anonymisedEmail("abc")).toBe("geloescht-abc@deleted.invalid");
  });
});
