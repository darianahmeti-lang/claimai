import { redirect } from "next/navigation";
import Link from "next/link";
import { getCurrentSession } from "@/security/session";
import { MFA_SETUP_PATH, mfaRequirement, sessionMeetsMfa } from "@/server/mfa-policy";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const session = await getCurrentSession();
  if (!session) redirect("/login");
  if (session.user.globalRole !== "SUPER_ADMIN") redirect("/app/dashboard");
  if (mfaRequirement({ globalRole: session.user.globalRole, memberships: [] }) && !sessionMeetsMfa(session)) {
    redirect(session.user.mfaEnabled ? "/login?mfa=required" : MFA_SETUP_PATH);
  }

  return (
    <div className="flex min-h-screen bg-slate-50">
      <aside className="hidden w-56 shrink-0 border-r border-slate-200 bg-slate-950 text-slate-300 md:block">
        <div className="flex h-16 items-center px-5 text-lg font-bold text-white">ClaimAI Admin</div>
        <nav className="space-y-1 px-3">
          <Link href="/admin/tenants" className="block rounded-md px-3 py-2 text-sm hover:bg-slate-800 hover:text-white">Mandanten</Link>
          <Link href="/admin/incidents" className="block rounded-md px-3 py-2 text-sm hover:bg-slate-800 hover:text-white">Sicherheitsvorfälle</Link>
          <Link href="/admin/test-email" className="block rounded-md px-3 py-2 text-sm hover:bg-slate-800 hover:text-white">Test-E-Mail</Link>
          <Link href="/app/dashboard" className="block rounded-md px-3 py-2 text-sm hover:bg-slate-800 hover:text-white">Zurück zur App</Link>
        </nav>
      </aside>
      <main className="flex-1 p-6">{children}</main>
    </div>
  );
}
