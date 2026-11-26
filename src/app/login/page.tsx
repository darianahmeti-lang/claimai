import { featureEnabled } from "@/lib/config";
import { ssoErrorMessage } from "@/lib/sso-messages";
import { LoginForm } from "./login-form";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const { sso_error, mfa } = await searchParams;
  // Sent here by the app when a session was opened without the second factor
  // an account must now use (src/server/mfa-policy.ts).
  const notice =
    mfa === "required"
      ? "Für Ihr Konto ist die Zwei-Faktor-Authentifizierung Pflicht. Bitte melden Sie sich erneut mit Passwort und Code an."
      : ssoErrorMessage(typeof sso_error === "string" ? sso_error : null);
  return <LoginForm ssoEnabled={featureEnabled("FEATURE_SSO")} ssoError={notice} />;
}
