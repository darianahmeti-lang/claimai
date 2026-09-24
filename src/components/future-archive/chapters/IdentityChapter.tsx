"use client";

import { motion } from "framer-motion";
import { future } from "@/data/future";
import { ChapterShell, Kicker, Reveal } from "../Chapter";

const { identity } = future;

const OFFSETS = [
  { x: -48, y: -18 },
  { x: 40, y: 12 },
  { x: -30, y: 30 },
  { x: 44, y: -22 },
  { x: -18, y: 40 },
  { x: 30, y: -34 },
  { x: 6, y: 26 },
];

export function IdentityChapter() {
  return (
    <ChapterShell id="identity">
      <Kicker>{identity.kicker}</Kicker>

      <Reveal>
        <h2 className="text-[17vw] font-light leading-[0.86] tracking-tight text-[#edeceb] sm:text-[13vw] lg:text-[9vw]">
          {identity.heading[0]}
          <br />
          <span className="fa-serif-em text-[#c8a875]">
            {identity.heading[1]}
          </span>
        </h2>
      </Reveal>

      <div className="relative mt-16 flex max-w-3xl flex-wrap gap-x-8 gap-y-5 lg:mt-24">
        {identity.qualities.map((quality, index) => {
          const offset = OFFSETS[index % OFFSETS.length];
          return (
            <motion.span
              key={quality}
              data-cursor
              initial={{ opacity: 0, x: offset.x, y: offset.y }}
              whileInView={{ opacity: 1, x: 0, y: 0 }}
              viewport={{ once: true, margin: "-10% 0px" }}
              transition={{
                duration: 1,
                delay: 0.15 + index * 0.08,
                ease: [0.16, 1, 0.3, 1],
              }}
              className="cursor-default text-sm tracking-[0.22em] text-white/55 transition-colors duration-300 hover:text-[#c8a875] sm:text-base"
            >
              {quality}
            </motion.span>
          );
        })}
      </div>

      <Reveal delay={0.25} className="mt-20 max-w-md space-y-2 lg:mt-28">
        {identity.statements.map((line) => (
          <p key={line} className="text-lg text-white/60 sm:text-xl">
            {line}
          </p>
        ))}
      </Reveal>
    </ChapterShell>
  );
}
