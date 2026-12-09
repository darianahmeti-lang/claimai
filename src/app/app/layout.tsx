import { redirect } from "next/navigation";
import Link from "next/link";
import { getCurrentSession } from "@/security/session";
import { listMembershipsForUser } from "@/server/tenant-context";
import { cookies } from "next/headers";
import { ACTIVE_TENANT_COOKIE } from "@/server/tenant-context";
import { AppSidebar } from "@/components/app-shell/sidebar";
import { TopBar } from "@/components/app-shell/topbar";
import { isProduction } from "@/lib/config";
import { MFA_SETUP_PATH, mfaRequirement, sessionMeetsMfa } from "@/server/mfa-policy";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const session = await getCurrentSession();
  if (!session) redirect("/login");

  const memberships = await listMembershipsForUser(session.userId);
  if (memberships.length === 0) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-slate-50 p-6 text-center">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Keine Organisation gefunden</h1>
          <p className="mt-2 text-slate-600">Ihr Konto ist noch keiner Organisation zugeordnet.</p>
          <Link href="/register" className="mt-4 inline-block underline">Organisation erstellen</Link>
        </div>
      </main>
    );
  }

  // The API refuses these sessions too (requireTenantContext); here the
  // person is sent where they can fix it instead of seeing errors.
  if (mfaRequirement({ globalRole: session.user.globalRole, memberships }) && !sessionMeetsMfa(session)) {
    redirect(session.user.mfaEnabled ? "/login?mfa=required" : MFA_SETUP_PATH);
  }

  const jar = await cookies();
  const requested = jar.get(ACTIVE_TENANT_COOKIE)?.value;
  const active = memberships.find((m) => m.tenantId === requested) ?? memberships[0];

  return (
    <div className="flex min-h-screen bg-slate-50 print:block print:bg-white">
      <a
        href="#inhalt"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-white focus:px-3 focus:py-2 focus:text-sm focus:shadow"
      >
        Zum Inhalt springen
      </a>
      <div className="print:hidden">
        <AppSidebar role={active.role} tenantName={active.tenant.name} />
      </div>
      {/* min-w-0: lets wide content (tables) scroll inside the page instead of widening it. */}
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="print:hidden">
        <TopBar
          user={session.user}
          tenants={memberships.map((m) => ({ id: m.tenantId, name: m.tenant.name, role: m.role }))}
          activeTenantId={active.tenantId}
          role={active.role}
          tenantName={active.tenant.name}
        />
        </div>
        {/* Outside production the environment holds seeded, synthetic
            records only — real customer data is refused at write time by
            the production gate. Saying so in the shell means a demo can
            never be mistaken for a live book of claims. */}
        {!isProduction && (
          <div className="border-b border-amber-300 bg-amber-100 px-4 py-2 text-sm text-amber-900 md:px-6">
            <strong>Demo-Umgebung</strong> — sämtliche Fälle, Personen und Beträge sind synthetische Testdaten.
            Keine echten Kundendaten.
          </div>
        )}
        <main id="inhalt" tabIndex={-1} className="min-w-0 flex-1 p-4 focus:outline-none md:p-6 print:p-0">{children}</main>
      </div>
    </div>
  );
}
