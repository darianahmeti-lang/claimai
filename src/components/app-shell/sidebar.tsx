import Link from "next/link";
import { LayoutDashboard, FileStack, Settings, ShieldCheck, KeyRound, Webhook, GitBranch, CreditCard, Users } from "lucide-react";
import type { Role } from "@prisma/client";

const NAV_BY_ROLE: Record<Role, { href: string; label: string; icon: React.ElementType }[]> = {
  TENANT_ADMIN: [
    { href: "/app/dashboard", label: "Dashboard", icon: LayoutDashboard },
    { href: "/app/claims", label: "Fälle", icon: FileStack },
    { href: "/app/settings", label: "Einstellungen", icon: Settings },
    { href: "/app/settings/users", label: "Team", icon: Users },
    { href: "/app/settings/rules", label: "Regeln", icon: GitBranch },
    { href: "/app/settings/api-keys", label: "API-Keys", icon: KeyRound },
    { href: "/app/settings/webhooks", label: "Webhooks", icon: Webhook },
    { href: "/app/settings/billing", label: "Abrechnung", icon: CreditCard },
    { href: "/app/privacy", label: "Privacy Center", icon: ShieldCheck },
  ],
  MANAGER: [
    { href: "/app/dashboard", label: "Dashboard", icon: LayoutDashboard },
    { href: "/app/claims", label: "Fälle", icon: FileStack },
    { href: "/app/settings/rules", label: "Regeln", icon: GitBranch },
    { href: "/app/privacy", label: "Privacy Center", icon: ShieldCheck },
  ],
  CLAIMS_AGENT: [
    { href: "/app/dashboard", label: "Dashboard", icon: LayoutDashboard },
    { href: "/app/claims", label: "Fälle", icon: FileStack },
  ],
  AUDITOR: [
    { href: "/app/dashboard", label: "Dashboard", icon: LayoutDashboard },
    { href: "/app/claims", label: "Fälle", icon: FileStack },
  ],
  VIEWER: [
    { href: "/app/dashboard", label: "Dashboard", icon: LayoutDashboard },
    { href: "/app/claims", label: "Fälle", icon: FileStack },
  ],
  // Parked role, kept for a future policyholder portal. No code path
  // creates a CUSTOMER membership today and nothing links a Customer
  // record to a login, so advertising navigation here would suggest a
  // portal that does not exist. The authorization guards that scope a
  // CUSTOMER to its own claims stay in place (src/server/claim-authz.ts,
  // listClaims, message visibility) — they are what makes the role safe
  // to switch on later.
  CUSTOMER: [],
};

export function AppSidebar({ role, tenantName }: { role: Role; tenantName: string }) {
  const items = NAV_BY_ROLE[role];
  return (
    <aside className="hidden w-64 shrink-0 flex-col border-r border-slate-200 bg-slate-950 text-slate-300 md:flex">
      <div className="flex h-16 items-center px-5">
        <Link href="/app/dashboard" className="text-lg font-bold text-white">ClaimAI</Link>
      </div>
      <div className="px-5 pb-3 text-xs uppercase tracking-wide text-slate-500">{tenantName}</div>
      <nav className="flex-1 space-y-1 px-3">
        {items.map((item) => (
          <Link key={item.href} href={item.href} className="flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium hover:bg-slate-800 hover:text-white">
            <item.icon className="h-4 w-4" />
            {item.label}
          </Link>
        ))}
      </nav>
      <div className="p-4 text-xs text-slate-500">Rolle: {role}</div>
    </aside>
  );
}
