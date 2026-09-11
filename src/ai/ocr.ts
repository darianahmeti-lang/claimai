import { config } from "@/lib/config";

/**
 * OCR / text extraction provider abstraction (spec §62-63). Tenant setting
 * would select the provider; for now the system default from
 * AI_PROVIDER_REGION-agnostic config is used. No provider API key is ever
 * exposed to the frontend.
 */
export interface OcrResult {
  text: string;
  provider: string;
}

export async function extractText(buffer: Buffer, mimeType: string): Promise<OcrResult> {
  if (mimeType === "application/pdf") {
    try {
      const { PDFParse } = await import("pdf-parse");
      const parser = new PDFParse({ data: new Uint8Array(buffer) });
      const result = await parser.getText();
      await parser.destroy();
      return { text: result.text.slice(0, 50_000), provider: "pdf-parse" };
    } catch {
      return { text: "", provider: "pdf-parse-failed" };
    }
  }

  // Image OCR requires a real provider (AWS Textract / Azure Document
  // Intelligence / Google Document AI) configured via env vars in
  // production. Without one, we degrade gracefully rather than blocking
  // the claim (spec §65, §188): AI analysis still runs on the structured
  // claim fields, just without image text.
  if (config.AI_PROVIDER === "mock") {
    return { text: "[Bilddokument - keine Texterkennung im Demo-/Mock-Modus konfiguriert]", provider: "mock" };
  }

  return { text: "", provider: "none-configured" };
}
