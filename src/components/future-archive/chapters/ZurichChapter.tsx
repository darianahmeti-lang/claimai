"use client";

import { useRef, useState } from "react";
import { motion, useMotionValue, useSpring, useTransform } from "framer-motion";
import { future } from "@/data/future";
import { cn } from "@/lib/utils";
import { ChapterShell, Kicker, Reveal } from "../Chapter";

const { zurich } = future;
type Landmark = (typeof zurich.landmarks)[number];

function LandmarkDot({ landmark }: { landmark: Landmark }) {
  const [open, setOpen] = useState(false);

  return (
    <div
      className="absolute -translate-x-1/2 -translate-y-1/2"
      style={{ left: `${landmark.x}%`, top: `${landmark.y}%` }}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      data-cursor
    >
      <span
        className={cn(
          "block h-1.5 w-1.5 rounded-full transition-all duration-500",
          open ? "scale-150 bg-[#c8a875]" : "bg-white/40",
        )}
      />
      <span
        className={cn(
          "pointer-events-none absolute left-1/2 top-4 w-max -translate-x-1/2 text-center transition-all duration-500",
          open ? "translate-y-0 opacity-100" : "-translate-y-1 opacity-0",
        )}
      >
        <span className="block text-[9px] tracking-[0.22em] text-[#c8a875]">
          {landmark.label}
        </span>
        <span className="mt-1 block max-w-[11rem] text-[10px] leading-snug text-white/55">
          {landmark.caption}
        </span>
      </span>
    </div>
  );
}

export function ZurichChapter() {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mx = useMotionValue(0);
  const my = useMotionValue(0);
  const sx = useSpring(mx, { damping: 30, stiffness: 60 });
  const sy = useSpring(my, { damping: 30, stiffness: 60 });

  const bgX = useTransform(sx, (v) => v * -16);
  const bgY = useTransform(sy, (v) => v * -16);
  const midX = useTransform(sx, (v) => v * -30);
  const midY = useTransform(sy, (v) => v * -30);

  const onMouseMove = (event: React.MouseEvent<HTMLDivElement>) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    mx.set((event.clientX - rect.left) / rect.width - 0.5);
    my.set((event.clientY - rect.top) / rect.height - 0.5);
  };

  const onMouseLeave = () => {
    mx.set(0);
    my.set(0);
  };

  return (
    <ChapterShell id="zurich" className="gap-16 lg:flex-row lg:items-center">
      <div className="lg:w-1/2">
        <Kicker>{zurich.kicker}</Kicker>
        <Reveal>
          <h2 className="text-[19vw] font-light leading-[0.85] tracking-tight text-[#edeceb] sm:text-[13vw] lg:text-[7vw]">
            {zurich.heading}
          </h2>
        </Reveal>
        <Reveal delay={0.2} className="mt-8 space-y-1">
          {zurich.statements.map((line) => (
            <p
              key={line}
              className="fa-serif-em text-2xl text-[#c8a875] sm:text-3xl"
            >
              {line}
            </p>
          ))}
        </Reveal>
      </div>

      <div
        ref={containerRef}
        onMouseMove={onMouseMove}
        onMouseLeave={onMouseLeave}
        data-cursor
        data-cursor-label="EXPLORE"
        className="relative mt-4 aspect-square w-full overflow-hidden border border-white/[0.08] lg:mt-0 lg:w-1/2"
      >
        <motion.svg
          style={{ x: bgX, y: bgY }}
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          className="absolute inset-[-12%] h-[124%] w-[124%] opacity-60"
        >
          <path
            d="M8,22 Q38,8 54,34 T92,44"
            stroke="rgba(237,236,235,0.22)"
            strokeWidth="0.3"
            fill="none"
          />
          <path
            d="M-2,56 Q30,62 50,50 T102,62"
            stroke="rgba(237,236,235,0.15)"
            strokeWidth="0.3"
            fill="none"
          />
          <path
            d="M18,92 Q46,68 60,72 T98,78"
            stroke="rgba(200,168,117,0.3)"
            strokeWidth="0.35"
            fill="none"
          />
          <circle
            cx="58"
            cy="74"
            r="18"
            stroke="rgba(237,236,235,0.1)"
            strokeWidth="0.25"
            fill="none"
          />
        </motion.svg>

        <motion.div style={{ x: midX, y: midY }} className="absolute inset-0">
          {zurich.landmarks.map((landmark) => (
            <LandmarkDot key={landmark.id} landmark={landmark} />
          ))}
        </motion.div>

        <span className="pointer-events-none absolute bottom-4 left-4 font-mono text-[9px] tracking-[0.2em] text-white/30">
          {zurich.heading.toUpperCase()} / 47.3769° N, 8.5417° E
        </span>
      </div>
    </ChapterShell>
  );
}
