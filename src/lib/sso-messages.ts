/**
 * Outcomes of a single-sign-on attempt that the user is told about. Shared
 * by the server, which redirects to /login?sso_error=<code>, and the login
 * page, which shows the sentence. Kept free of server imports.
 */
export const SSO_ERROR_MESSAGES = {
  SSO_DISABLED: "Die Anmeldung über ein Firmenkonto ist nicht aktiviert.",
  NOT_CONFIGURED: "Für diese E-Mail-Domain ist keine Anmeldung über ein Firmenkonto eingerichtet.",
  STATE_INVALID: "Die Anmeldung ist abgelaufen oder ungültig. Bitte versuchen Sie es erneut.",
  PROVIDER_ERROR:
    "Ihr Identity-Provider hat die Anmeldung nicht bestätigt. Bitte versuchen Sie es erneut oder wenden Sie sich an Ihre IT.",
  EMAIL_MISSING: "Ihr Identity-Provider hat keine bestätigte E-Mail-Adresse übermittelt.",
  DOMAIN_NOT_ALLOWED: "Diese E-Mail-Adresse ist für die Anmeldung über diesen Identity-Provider nicht freigegeben.",
  NOT_A_MEMBER: "Ihr Konto ist für ClaimAI noch nicht freigeschaltet. Bitte wenden Sie sich an Ihre Administration.",
  ACCOUNT_DISABLED: "Ihr Konto ist deaktiviert. Bitte wenden Sie sich an Ihre Administration.",
  SUPER_ADMIN_NOT_ALLOWED: "Dieses Konto kann sich nicht über ein Firmenkonto anmelden.",
} as const;

export type SsoErrorCode = keyof typeof SSO_ERROR_MESSAGES;

export function ssoErrorMessage(code: string | null | undefined): string | null {
  if (!code) return null;
  return code in SSO_ERROR_MESSAGES ? SSO_ERROR_MESSAGES[code as SsoErrorCode] : SSO_ERROR_MESSAGES.PROVIDER_ERROR;
}
