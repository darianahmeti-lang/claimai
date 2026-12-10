import { LayoutDashboard, FileStack, Settings, ShieldCheck, KeyRound, Webhook, GitBranch, CreditCard, Users, ListChecks } from "lucide-react";
import type { Role } from "@prisma/client";

export interface NavItem {
  href: string;
  label: string;
  icon: React.ElementType;
}

/**
 * Navigation per role, shared by the desktop sidebar and the mobile menu.
 * Only a convenience: every page and API route checks the role itself.
 */
export const NAV_BY_ROLE: Record<Role, NavItem[]> = {
  TENANT_ADMIN: [
    { href: "/app/dashboard", label: "Dashboard", icon: LayoutDashboard },
    { href: "/app/claims", label: "Fälle", icon: FileStack },
    { href: "/app/settings", label: "Einstellungen", icon: Settings },
    { href: "/app/settings/users", label: "Team", icon: Users },
    { href: "/app/settings/rules", label: "Regeln", icon: GitBranch },
    { href: "/app/pruefqualitaet", label: "Prüfqualität", icon: ListChecks },
    { href: "/app/settings/api-keys", label: "API-Keys", icon: KeyRound },
    { href: "/app/settings/webhooks", label: "Webhooks", icon: Webhook },
    { href: "/app/settings/billing", label: "Abrechnung", icon: CreditCard },
    { href: "/app/privacy", label: "Privacy Center", icon: ShieldCheck },
  ],
  MANAGER: [
    { href: "/app/dashboard", label: "Dashboard", icon: LayoutDashboard },
    { href: "/app/claims", label: "Fälle", icon: FileStack },
    { href: "/app/settings/rules", label: "Regeln", icon: GitBranch },
    { href: "/app/pruefqualitaet", label: "Prüfqualität", icon: ListChecks },
    { href: "/app/privacy", label: "Privacy Center", icon: ShieldCheck },
  ],
  CLAIMS_AGENT: [
    { href: "/app/dashboard", label: "Dashboard", icon: LayoutDashboard },
    { href: "/app/claims", label: "Fälle", icon: FileStack },
  ],
  AUDITOR: [
    { href: "/app/dashboard", label: "Dashboard", icon: LayoutDashboard },
    { href: "/app/claims", label: "Fälle", icon: FileStack },
    { href: "/app/pruefqualitaet", label: "Prüfqualität", icon: ListChecks },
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

/** The item for the current page: the longest matching prefix, so /app/settings/users marks "Team", not "Einstellungen". */
export function activeHref(items: NavItem[], pathname: string): string | null {
  const matches = items.filter((i) => pathname === i.href || pathname.startsWith(`${i.href}/`));
  return matches.sort((a, b) => b.href.length - a.href.length)[0]?.href ?? null;
}
