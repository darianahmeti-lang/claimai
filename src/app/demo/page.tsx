import Link from "next/link";
import { SiteHeader } from "@/components/marketing/site-header";
import { SiteFooter } from "@/components/marketing/site-footer";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { buttonVariants } from "@/components/ui/button";

export default function DemoPage() {
  return (
    <>
      <SiteHeader />
      <main className="flex-1">
        <section className="mx-auto max-w-2xl px-4 py-16">
          <h1 className="text-3xl font-bold text-slate-900">Demo-Umgebung</h1>
          <p className="mt-4 text-slate-600">
            Nach <code>npm run db:seed</code> steht lokal eine Demo-Organisation mit synthetischen Testfällen zur
            Verfügung. Alle Demo-Daten sind klar als solche gekennzeichnet und nie echte Kundendaten.
          </p>
          <Card className="mt-8">
            <CardHeader>
              <CardTitle>Demo-Zugang</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-sm text-slate-600">
              <p>Mandant: <strong>Demo Insurance AG</strong></p>
              <p>E-Mail und Passwort werden beim Seed-Lauf ausgegeben (siehe README, Abschnitt „Demo-Zugang“).</p>
              <Link href="/login" className={buttonVariants({ className: "mt-4 w-full" })}>
                Zum Login
              </Link>
            </CardContent>
          </Card>
          <p className="mt-6 text-sm text-slate-500">
            Für eine geführte Demo mit Ihrem Team: <Link href="/contact" className="underline">Demo anfragen</Link>.
          </p>
        </section>
      </main>
      <SiteFooter />
    </>
  );
}
