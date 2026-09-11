"use client";

import { useRouter } from "next/navigation";
import { LogOut } from "lucide-react";
import { apiFetch } from "@/lib/csrf-client";
import { NotificationBell } from "@/components/app-shell/notification-bell";

interface TenantOption { id: string; name: string; role: string }

export function TopBar({
  user,
  tenants,
  activeTenantId,
}: {
  user: { email: string; firstName: string | null; lastName: string | null };
  tenants: TenantOption[];
  activeTenantId: string;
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
    <header className="flex h-16 items-center justify-between border-b border-slate-200 bg-white px-6">
      <div>
        {tenants.length > 1 ? (
          <select
            value={activeTenantId}
            onChange={(e) => switchTenant(e.target.value)}
            className="rounded-md border border-slate-200 px-2 py-1 text-sm"
            aria-label="Mandant wechseln"
          >
            {tenants.map((t) => (
              <option key={t.id} value={t.id}>{t.name}</option>
            ))}
          </select>
        ) : null}
      </div>
      <div className="flex items-center gap-4">
        <NotificationBell />
        <span className="text-sm text-slate-600">{user.firstName ?? user.email}</span>
        <button onClick={logout} aria-label="Abmelden" className="rounded-md p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-900">
          <LogOut className="h-4 w-4" />
        </button>
      </div>
    </header>
  );
}
