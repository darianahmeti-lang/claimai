import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { billingIsLive } from "@/services/billing-service";
import { BillingActions } from "./billing-actions";

export default function BillingPage() {
  const billingEnabled = billingIsLive();

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900">Abrechnung</h1>
        <p className="mt-2 text-sm text-slate-600">
          Verwalten Sie Ihr ClaimAI-Abonnement und wählen Sie den passenden Leistungsumfang für Ihr Unternehmen.
        </p>
      </div>

      {!billingEnabled && (
        <Card className="border-amber-300 bg-amber-50">
          <CardHeader>
            <CardTitle className="text-base text-amber-950">Online-Abrechnung noch nicht verfügbar</CardTitle>
          </CardHeader>
          <CardContent className="text-sm text-amber-900">
            Der Zahlungsanbieter ist für diese Umgebung noch nicht vollständig eingerichtet. Es wird kein Abonnement
            aktiviert und es werden keine Zahlungen ausgelöst. Bitte kontaktieren Sie ClaimAI, wenn Sie ein Angebot
            für Ihr Unternehmen wünschen.
          </CardContent>
        </Card>
      )}

      <BillingActions enabled={billingEnabled} />

      <p className="text-xs text-slate-500">
        Abonnements werden erst nach erfolgreicher Bestätigung durch den Zahlungsanbieter aktiviert. Angezeigte Preise
        verstehen sich pro Monat und müssen vor dem Verkaufsstart vertraglich und steuerlich geprüft werden.
      </p>
    </div>
  );
}
