"use client";

import { useEffect, useRef, useState } from "react";
import { Menu, X } from "lucide-react";
import type { Role } from "@prisma/client";
import { NavLinks } from "@/components/app-shell/nav-links";
import { ROLE_LABEL } from "@/domain/labels";

/**
 * Navigation below the md breakpoint, where the sidebar is hidden. A native
 * modal <dialog> keeps focus inside while open and closes on Escape; focus
 * returns to the menu button afterwards.
 */
export function MobileNav({ role, tenantName }: { role: Role; tenantName: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  // Wider than md the sidebar is shown and this wrapper hidden; an open modal
  // would stay invisible yet keep the page inert, so it closes instead.
  useEffect(() => {
    const wide = window.matchMedia("(min-width: 768px)");
    const onChange = () => {
      if (wide.matches) dialog.current?.close();
    };
    wide.addEventListener("change", onChange);
    return () => wide.removeEventListener("change", onChange);
  }, []);

  return (
    <div className="md:hidden">
      <button
        ref={button}
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Menü öffnen"
        aria-haspopup="dialog"
        aria-expanded={open}
        className="rounded-md p-2 text-slate-600 hover:bg-slate-100 hover:text-slate-900"
      >
        <Menu className="h-5 w-5" aria-hidden="true" />
      </button>
      <dialog
        ref={dialog}
        aria-label="Navigation"
        onClose={() => {
          setOpen(false);
          button.current?.focus();
        }}
        onClick={(e) => {
          // The panel below fills the dialog, so only a click on the backdrop reaches the dialog element itself.
          if (e.target === e.currentTarget) setOpen(false);
        }}
        className="m-0 h-full max-h-none w-72 max-w-[85vw] bg-slate-950 p-0 text-slate-300 backdrop:bg-slate-900/50"
      >
        <div className="flex h-full flex-col">
        <div className="flex h-16 items-center justify-between px-5">
          <span className="text-lg font-bold text-white">ClaimAI</span>
          <button type="button" onClick={() => setOpen(false)} aria-label="Menü schliessen" className="rounded-md p-2 hover:bg-slate-800 hover:text-white">
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
        <div className="px-5 pb-3 text-xs uppercase tracking-wide text-slate-400">{tenantName}</div>
        <nav aria-label="Hauptnavigation" className="px-3">
          <NavLinks role={role} onNavigate={() => setOpen(false)} />
        </nav>
        <div className="mt-auto p-5 text-xs text-slate-400">Rolle: {ROLE_LABEL[role]}</div>
        </div>
      </dialog>
    </div>
  );
}
