import { featureEnabled } from "@/lib/config";
import { ssoErrorMessage } from "@/lib/sso-messages";
import { LoginForm } from "./login-form";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const { sso_error } = await searchParams;
  return (
    <LoginForm
      ssoEnabled={featureEnabled("FEATURE_SSO")}
      ssoError={ssoErrorMessage(typeof sso_error === "string" ? sso_error : null)}
    />
  );
}
