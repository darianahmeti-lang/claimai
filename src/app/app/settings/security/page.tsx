import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { MfaSetup } from "@/components/security/mfa-setup";
import { getCurrentSession } from "@/security/session";

export default async function SecuritySettingsPage() {
  const session = await getCurrentSession();

  return (
    <div className="max-w-md space-y-6">
      <h1 className="text-2xl font-semibold text-slate-900">Sicherheit</h1>
      <Card>
        <CardHeader>
          <CardTitle>Zwei-Faktor-Authentifizierung (TOTP)</CardTitle>
          <CardDescription>
            Für Administratoren in Produktion Pflicht; Ihr Mandant kann sie für alle Benutzer verlangen.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {session?.user.mfaEnabled ? (
            <p className="text-sm text-emerald-700">Für Ihr Konto ist die Zwei-Faktor-Authentifizierung aktiv.</p>
          ) : (
            <MfaSetup />
          )}
        </CardContent>
      </Card>
    </div>
  );
}
