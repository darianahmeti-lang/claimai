"use client";

import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { future } from "@/data/future";
import { cn } from "@/lib/utils";
import { ArchiveImage } from "../ArchiveImage";
import { ChapterShell, Kicker, Reveal } from "../Chapter";

const { residence } = future;

export function ResidenceChapter() {
  const [active, setActive] = useState(0);
  const space = residence.spaces[active];

  return (
    <ChapterShell
      id="residence"
      className="gap-14 lg:flex-row lg:items-stretch lg:gap-16 lg:py-24"
    >
      <div className="flex flex-col justify-center lg:w-[38%]">
        <Kicker>{residence.kicker}</Kicker>
        <Reveal>
          <h2 className="text-[15vw] font-light leading-[0.88] tracking-tight text-[#edeceb] sm:text-[10vw] lg:text-[5vw]">
            {residence.heading}
          </h2>
        </Reveal>
        <Reveal delay={0.15} className="mt-6 space-y-1">
          {residence.statements.map((line) => (
            <p key={line} className="text-lg text-white/60 sm:text-xl">
              {line}
            </p>
          ))}
        </Reveal>

        <div className="mt-14 flex flex-col lg:mt-20">
          {residence.spaces.map((item, index) => (
            <button
              key={item.id}
              type="button"
              data-cursor
              onMouseEnter={() => setActive(index)}
              onFocus={() => setActive(index)}
              onClick={() => setActive(index)}
              className={cn(
                "flex items-center gap-4 border-b border-white/10 py-3 text-left transition-colors first:border-t first:border-t-white/10",
                index === active
                  ? "text-[#edeceb]"
                  : "text-white/40 hover:text-white/70",
              )}
            >
              <span className="font-mono text-[10px]">
                {String(index + 1).padStart(2, "0")}
              </span>
              <span className="text-sm tracking-[0.2em]">{item.label}</span>
              <span className="ml-auto hidden text-xs text-white/35 sm:block">
                {item.caption}
              </span>
            </button>
          ))}
        </div>
      </div>

      <div className="relative aspect-[4/5] w-full overflow-hidden lg:aspect-auto lg:w-[62%]">
        <AnimatePresence mode="wait">
          <motion.div
            key={space.id}
            initial={{ opacity: 0, scale: 1.03 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.9, ease: [0.16, 1, 0.3, 1] }}
            className="absolute inset-0"
          >
            <ArchiveImage
              src={space.image}
              alt={`${residence.heading} — ${space.label}`}
              caption={`RESIDENCE / ${space.label}`}
              sweep
              className="h-full w-full"
            />
          </motion.div>
        </AnimatePresence>
      </div>
    </ChapterShell>
  );
}
