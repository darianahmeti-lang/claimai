import { redirect } from "next/navigation";
import Link from "next/link";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { MfaSetup } from "@/components/security/mfa-setup";
import { getCurrentSession } from "@/security/session";
import { listMembershipsForUser } from "@/server/tenant-context";
import { mfaRequirement, sessionMeetsMfa } from "@/server/mfa-policy";

/**
 * Where an account that must use a second factor, but has none yet, is sent
 * from every page of the app. Outside /app on purpose: the app layout is
 * what redirects here.
 */
export default async function MfaEnforcedSetupPage() {
  const session = await getCurrentSession();
  if (!session) redirect("/login");

  const memberships = await listMembershipsForUser(session.userId);
  const reason = mfaRequirement({ globalRole: session.user.globalRole, memberships });
  if (!reason || sessionMeetsMfa(session)) redirect("/app/dashboard");
  if (session.user.mfaEnabled) redirect("/login?mfa=required");

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
      <Card className="w-full max-w-md">
        <CardHeader>
          <Link href="/" className="mb-2 text-lg font-bold">ClaimAI</Link>
          <CardTitle>Zwei-Faktor-Authentifizierung einrichten</CardTitle>
          <CardDescription>
            {reason === "ADMIN"
              ? "Für Administratoren ist die Zwei-Faktor-Authentifizierung Pflicht."
              : "Ihr Mandant verlangt die Zwei-Faktor-Authentifizierung für alle Benutzer."}{" "}
            Richten Sie sie jetzt ein, um ClaimAI weiter zu nutzen. Sie benötigen eine Authenticator-App wie Microsoft
            Authenticator, Google Authenticator oder 1Password.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <MfaSetup />
        </CardContent>
      </Card>
    </main>
  );
}
