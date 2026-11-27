import { describe, it, expect } from "vitest";
import { maskEmail, maskEmailsInText, fileKind, anonymisedEmail, isReservedEmail } from "@/lib/privacy";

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
    expect(fileKind("foto.jpeg")).toBe("jpeg");
    expect(fileKind("ohne-endung")).toBe("unknown");
    expect(fileKind(".bashrc")).toBe("unknown");
    // Whatever follows the last dot may be part of a name: only known types are named.
    expect(fileKind("Bericht.Meier")).toBe("other");
  });

  it("builds an undeliverable placeholder address nobody can register in advance", () => {
    const a = anonymisedEmail("abc");
    expect(a).toMatch(/^geloescht-abc-[0-9a-f]{12}@deleted\.invalid$/);
    expect(anonymisedEmail("abc")).not.toBe(a);
    expect(isReservedEmail(a)).toBe(true);
    expect(isReservedEmail(" X@Deleted.Invalid ")).toBe(true);
    expect(isReservedEmail("rita@example.ch")).toBe(false);
  });
});
