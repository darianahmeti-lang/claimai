"use client";

import { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { future } from "@/data/future";
import { SecretReveal } from "./SecretReveal";
import { WireframeArchive } from "./WireframeArchive";
import { usePrefersReducedMotion } from "./hooks/usePrefersReducedMotion";

const { opening, easterEggs } = future;

export function OpeningSequence({ onEnter }: { onEnter: () => void }) {
  const [exiting, setExiting] = useState(false);
  const [dismounted, setDismounted] = useState(false);
  const enteredRef = useRef(false);
  const reducedMotion = usePrefersReducedMotion();

  useEffect(() => {
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = "";
    };
  }, []);

  useEffect(() => {
    const enter = () => {
      if (enteredRef.current) return;
      enteredRef.current = true;
      setExiting(true);
      document.body.style.overflow = "";
      onEnter();
      window.setTimeout(() => setDismounted(true), 1100);
    };

    const onWheel = (event: WheelEvent) => {
      if (event.deltaY > 4) enter();
    };
    const onTouch = () => enter();
    const onKey = (event: KeyboardEvent) => {
      if (
        event.key === "ArrowDown" ||
        event.key === " " ||
        event.key === "Enter"
      )
        enter();
    };

    window.addEventListener("wheel", onWheel, { passive: true });
    window.addEventListener("touchmove", onTouch, { passive: true });
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("wheel", onWheel);
      window.removeEventListener("touchmove", onTouch);
      window.removeEventListener("keydown", onKey);
    };
  }, [onEnter]);

  if (dismounted) return null;

  const step = reducedMotion ? 0.15 : 1;

  return (
    <motion.div
      className="fixed inset-0 z-[80] flex flex-col items-center justify-center bg-[#07070a] px-6 text-center"
      animate={
        exiting
          ? { opacity: 0, filter: "blur(6px)" }
          : { opacity: 1, filter: "blur(0px)" }
      }
      transition={{
        duration: reducedMotion ? 0.2 : 1.1,
        ease: [0.76, 0, 0.24, 1],
      }}
    >
      <WireframeArchive className="pointer-events-none absolute inset-0 h-full w-full opacity-[0.14]" />

      <motion.p
        initial={{ opacity: 0, letterSpacing: "0.1em" }}
        animate={{ opacity: 1, letterSpacing: "0.4em" }}
        transition={{
          delay: 0.5 * step,
          duration: 1.4 * step,
          ease: "easeOut",
        }}
        className="text-[10px] uppercase text-white/50 sm:text-xs"
      >
        {opening.lines[0]}
      </motion.p>

      <motion.h1
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{
          delay: 1.6 * step,
          duration: 1.3 * step,
          ease: [0.16, 1, 0.3, 1],
        }}
        className="mt-5 text-[13vw] font-light leading-[0.95] tracking-tight text-[#edeceb] sm:text-[9vw] lg:text-[6.5vw]"
      >
        {opening.lines[1]}
      </motion.h1>

      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ delay: 2.9 * step, duration: 1 * step }}
        className="mt-6"
      >
        <SecretReveal message={easterEggs.keepGoing}>
          <span className="font-mono text-sm tracking-[0.3em] text-[#c8a875]">
            {opening.lines[2]}
          </span>
        </SecretReveal>
      </motion.div>

      <motion.p
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ delay: 3.7 * step, duration: 1.2 * step }}
        className="mx-auto mt-10 max-w-xs text-[11px] leading-relaxed tracking-[0.08em] text-white/45 sm:max-w-sm"
      >
        {opening.kicker}
      </motion.p>

      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ delay: 4.6 * step, duration: 1 * step }}
        className="absolute bottom-12 flex flex-col items-center gap-3"
      >
        <span className="text-[10px] tracking-[0.35em] text-white/40">
          {opening.cta}
        </span>
        <span className="fa-blink block h-8 w-px bg-white/30" aria-hidden />
      </motion.div>
    </motion.div>
  );
}
