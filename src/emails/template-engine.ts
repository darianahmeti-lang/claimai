import { escapeHtml } from "@/emails/templates/base";

/**
 * Safe variable substitution for tenant-configurable customer message
 * templates (spec §66). Only whitelisted `{{variable}}` placeholders are
 * replaced; there is no code execution path (no eval, no Function, no
 * nested template lookups), which rules out template injection.
 */
export function renderTenantTemplate(template: string, variables: Record<string, string>): string {
  return template.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_match, key: string) => {
    if (Object.prototype.hasOwnProperty.call(variables, key)) {
      return escapeHtml(variables[key]);
    }
    return ""; // unknown placeholder -> drop rather than leak the raw token
  });
}

export const CUSTOMER_TEMPLATES = {
  CLAIM_RECEIVED: "Guten Tag {{customerName}}\n\nWir haben Ihre Schadenmeldung {{claimNumber}} erhalten und prüfen diese.",
  NEEDS_INFORMATION: "Guten Tag {{customerName}}\n\nFür Ihre Schadenmeldung {{claimNumber}} benötigen wir weitere Angaben.",
  UNDER_REVIEW: "Guten Tag {{customerName}}\n\nIhre Schadenmeldung {{claimNumber}} wird derzeit geprüft.",
  APPROVED: "Guten Tag {{customerName}}\n\nIhre Schadenmeldung {{claimNumber}} wurde genehmigt.",
  REJECTED: "Guten Tag {{customerName}}\n\nIhre Schadenmeldung {{claimNumber}} konnte leider nicht genehmigt werden.",
  CLOSED: "Guten Tag {{customerName}}\n\nIhre Schadenmeldung {{claimNumber}} wurde abgeschlossen.",
} as const;

export type CustomerTemplateKey = keyof typeof CUSTOMER_TEMPLATES;
