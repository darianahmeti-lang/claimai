"use client";

import { useRouter } from "next/navigation";
import { LogOut } from "lucide-react";
import { apiFetch } from "@/lib/csrf-client";
import { NotificationBell } from "@/components/app-shell/notification-bell";
import { MobileNav } from "@/components/app-shell/mobile-nav";
import type { Role } from "@prisma/client";

interface TenantOption { id: string; name: string; role: string }

export function TopBar({
  user,
  tenants,
  activeTenantId,
  role,
  tenantName,
}: {
  user: { email: string; firstName: string | null; lastName: string | null };
  tenants: TenantOption[];
  activeTenantId: string;
  role: Role;
  tenantName: string;
}) {
  const router = useRouter();

  async function switchTenant(tenantId: string) {
    await apiFetch("/api/v1/tenants/switch", { method: "POST", body: JSON.stringify({ tenantId }) });
    router.refresh();
  }

  async function logout() {
    await apiFetch("/api/v1/auth/logout", { method: "POST" });
    router.push("/login");
    router.refresh();
  }

  return (
    <header className="flex h-16 items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 md:px-6">
      <div className="flex min-w-0 items-center gap-2">
        <MobileNav role={role} tenantName={tenantName} />
        {tenants.length > 1 ? (
          <select
            value={activeTenantId}
            onChange={(e) => switchTenant(e.target.value)}
            className="max-w-[10rem] truncate rounded-md border border-slate-200 px-2 py-1 text-sm sm:max-w-none"
            aria-label="Mandant wechseln"
          >
            {tenants.map((t) => (
              <option key={t.id} value={t.id}>{t.name}</option>
            ))}
          </select>
        ) : null}
      </div>
      <div className="flex shrink-0 items-center gap-2 sm:gap-4">
        <NotificationBell />
        <span className="hidden max-w-[12rem] truncate text-sm text-slate-600 sm:inline">{user.firstName ?? user.email}</span>
        <button onClick={logout} aria-label="Abmelden" className="rounded-md p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-900">
          <LogOut className="h-4 w-4" />
        </button>
      </div>
    </header>
  );
}
