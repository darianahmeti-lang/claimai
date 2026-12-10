"use client";

import { Printer } from "lucide-react";

/** Opens the browser's print dialog; there the report can also be saved as PDF. */
export function PrintButton() {
  return (
    <button
      type="button"
      onClick={() => window.print()}
      className="inline-flex items-center gap-2 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-800 hover:bg-slate-50 print:hidden"
    >
      <Printer className="h-4 w-4" aria-hidden="true" /> Drucken / als PDF speichern
    </button>
  );
}
