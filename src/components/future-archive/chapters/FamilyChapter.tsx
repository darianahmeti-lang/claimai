"use client";

import { future } from "@/data/future";
import { ChapterShell, Kicker, Reveal } from "../Chapter";

const { family } = future;

export function FamilyChapter() {
  return (
    <ChapterShell id="family" className="items-center text-center">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            "radial-gradient(60% 50% at 50% 55%, rgba(200,168,117,0.06), transparent 70%)",
        }}
      />

      <Kicker className="mb-14 lg:mb-20">{family.kicker}</Kicker>

      <Reveal>
        <h2 className="fa-serif-em max-w-3xl text-3xl leading-snug text-[#edeceb] sm:text-5xl lg:text-6xl">
          {family.statement}
        </h2>
      </Reveal>

      <Reveal
        delay={0.35}
        className="mt-16 flex flex-wrap items-center justify-center gap-x-10 gap-y-6 lg:mt-24"
      >
        {family.words.map((word) => (
          <span
            key={word}
            className="text-xs tracking-[0.35em] text-white/45 sm:text-sm"
          >
            {word}
          </span>
        ))}
      </Reveal>

      <Reveal delay={0.55} className="mt-16 lg:mt-24">
        {family.statements.map((line) => (
          <p key={line} className="text-base text-white/50 sm:text-lg">
            {line}
          </p>
        ))}
      </Reveal>
    </ChapterShell>
  );
}
