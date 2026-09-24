"use client";

import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { cn } from "@/lib/utils";

/** A tasteful, hidden hover/long-press reveal. Used for the Easter eggs. */
export function SecretReveal({
  children,
  message,
  className,
  align = "center",
}: {
  children: React.ReactNode;
  message: string;
  className?: string;
  align?: "center" | "left";
}) {
  const [open, setOpen] = useState(false);

  return (
    <span
      className={cn("relative inline-block", className)}
      data-cursor
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onTouchStart={() => setOpen((value) => !value)}
    >
      {children}
      <AnimatePresence>
        {open ? (
          <motion.span
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 6 }}
            transition={{ duration: 0.45, ease: "easeOut" }}
            className={cn(
              "pointer-events-none absolute top-full z-20 mt-3 w-max whitespace-nowrap text-[10px] tracking-[0.22em] text-[#c8a875]",
              align === "center" ? "left-1/2 -translate-x-1/2" : "left-0",
            )}
          >
            {message}
          </motion.span>
        ) : null}
      </AnimatePresence>
    </span>
  );
}
