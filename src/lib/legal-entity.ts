import { config, type AppEnv } from "@/lib/config";

/**
 * The company that operates this installation, as shown in the Impressum
 * and named in the privacy policy and terms.
 *
 * Read from configuration only. There is deliberately no fallback: an
 * unconfigured environment shows that the details are missing rather than a
 * placeholder or an invented name. Production refuses to start without the
 * required fields (src/lib/config.ts).
 */
export interface LegalEntity {
  name: string;
  address: string;
  email: string;
  phone?: string;
  representatives?: string;
  registerEntry?: string;
  vatId?: string;
}

type LegalConfig = Pick<
  AppEnv,
  | "LEGAL_COMPANY_NAME"
  | "LEGAL_COMPANY_ADDRESS"
  | "LEGAL_CONTACT_EMAIL"
  | "LEGAL_PHONE"
  | "LEGAL_REPRESENTATIVES"
  | "LEGAL_REGISTER_ENTRY"
  | "LEGAL_VAT_ID"
>;

/** Null unless name, address and contact email are all set. */
export function legalEntityFrom(c: LegalConfig): LegalEntity | null {
  if (!c.LEGAL_COMPANY_NAME || !c.LEGAL_COMPANY_ADDRESS || !c.LEGAL_CONTACT_EMAIL) return null;
  return {
    name: c.LEGAL_COMPANY_NAME,
    address: c.LEGAL_COMPANY_ADDRESS,
    email: c.LEGAL_CONTACT_EMAIL,
    phone: c.LEGAL_PHONE,
    representatives: c.LEGAL_REPRESENTATIVES,
    registerEntry: c.LEGAL_REGISTER_ENTRY,
    vatId: c.LEGAL_VAT_ID,
  };
}

export function getLegalEntity(): LegalEntity | null {
  return legalEntityFrom(config);
}

/** The variables an operator has to set, for the notice on an unconfigured page. */
export const REQUIRED_LEGAL_SETTINGS = ["LEGAL_COMPANY_NAME", "LEGAL_COMPANY_ADDRESS", "LEGAL_CONTACT_EMAIL"] as const;
