import Link from "next/link";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { buttonVariants } from "@/components/ui/button";

/**
 * ClaimAI is sold to insurers, so there is no self-service signup: an
 * insurer's tenant is opened by ClaimAI, which invites its first
 * administrator. This page exists because the route was public before and
 * may still be linked or bookmarked — it explains the actual way in.
 */
export const metadata = {
  title: "Zugang zu ClaimAI",
};

export default function RegisterPage() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>Zugang zu ClaimAI</CardTitle>
          <CardDescription>
            ClaimAI wird für Versicherungsunternehmen eingerichtet. Mandanten werden nicht selbst angelegt.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4 text-sm text-slate-700">
          <p>
            <span className="font-medium">Sie wurden eingeladen?</span> Verwenden Sie den Link aus Ihrer
            Einladungs-E-Mail, um Ihr Passwort zu vergeben und Ihren Zugang zu aktivieren.
          </p>
          <p>
            <span className="font-medium">Ihr Unternehmen nutzt ClaimAI bereits?</span> Ihre Administratorin oder Ihr
            Administrator im Haus kann Sie für Ihre Schadenabteilung einladen.
          </p>
          <p>
            <span className="font-medium">Noch kein Zugang?</span> Sprechen Sie mit uns über einen Pilotbetrieb für Ihr
            Unternehmen.
          </p>
          <div className="flex flex-wrap gap-3 pt-2">
            <Link href="/contact" className={buttonVariants({ size: "sm" })}>
              Kontakt aufnehmen
            </Link>
            <Link href="/login" className={buttonVariants({ size: "sm", variant: "outline" })}>
              Zur Anmeldung
            </Link>
          </div>
        </CardContent>
      </Card>
    </main>
  );
}
