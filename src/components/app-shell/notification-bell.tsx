"use client";

import { useQuery } from "@tanstack/react-query";
import { Bell } from "lucide-react";
import { useState } from "react";
import { formatDate } from "@/lib/utils";

interface Notification { id: string; title: string; body: string; readAt: string | null; createdAt: string }

export function NotificationBell() {
  const [open, setOpen] = useState(false);
  const { data } = useQuery({
    queryKey: ["notifications"],
    queryFn: async (): Promise<{ notifications: Notification[] }> => {
      const res = await fetch("/api/v1/notifications");
      if (!res.ok) return { notifications: [] };
      return res.json();
    },
    refetchInterval: 30_000,
  });

  const unread = data?.notifications.filter((n) => !n.readAt).length ?? 0;

  return (
    <div className="relative">
      <button onClick={() => setOpen((o) => !o)} aria-label="Benachrichtigungen" className="relative rounded-md p-2 text-slate-500 hover:bg-slate-100">
        <Bell className="h-4 w-4" />
        {unread > 0 && <span className="absolute -top-0.5 -right-0.5 h-4 w-4 rounded-full bg-red-600 text-[10px] font-bold text-white">{unread}</span>}
      </button>
      {open && (
        <div className="absolute right-0 z-50 mt-2 w-80 rounded-md border border-slate-200 bg-white shadow-lg">
          <div className="max-h-96 overflow-y-auto p-2">
            {!data?.notifications.length && <p className="p-3 text-sm text-slate-500">Keine Benachrichtigungen.</p>}
            {data?.notifications.map((n) => (
              <div key={n.id} className={`rounded-md p-2 text-sm ${!n.readAt ? "bg-slate-50" : ""}`}>
                <div className="font-medium text-slate-900">{n.title}</div>
                <div className="text-slate-600">{n.body}</div>
                <div className="mt-1 text-xs text-slate-400">{formatDate(n.createdAt)}</div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
