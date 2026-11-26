import Link from "next/link";
import type { Role } from "@prisma/client";
import { NavLinks } from "@/components/app-shell/nav-links";
import { ROLE_LABEL } from "@/domain/labels";

export function AppSidebar({ role, tenantName }: { role: Role; tenantName: string }) {
  return (
    <aside className="hidden w-64 shrink-0 flex-col border-r border-slate-200 bg-slate-950 text-slate-300 md:flex">
      <div className="flex h-16 items-center px-5">
        <Link href="/app/dashboard" className="text-lg font-bold text-white">ClaimAI</Link>
      </div>
      <div className="px-5 pb-3 text-xs uppercase tracking-wide text-slate-400">{tenantName}</div>
      <nav aria-label="Hauptnavigation" className="flex-1 px-3">
        <NavLinks role={role} />
      </nav>
      <div className="p-4 text-xs text-slate-400">Rolle: {ROLE_LABEL[role]}</div>
    </aside>
  );
}
