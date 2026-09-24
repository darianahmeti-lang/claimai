"use client";

import { future } from "@/data/future";
import { ChapterShell, Kicker, Reveal } from "../Chapter";

const { career } = future;

export function CareerChapter() {
  return (
    <ChapterShell id="career">
      <Kicker>{career.kicker}</Kicker>

      <Reveal>
        <h2 className="text-[11vw] font-light leading-[0.92] tracking-tight text-[#edeceb] sm:text-[7.5vw] lg:text-[5vw]">
          {career.heading[0]}
          <br />
          <span className="fa-serif-em text-[#c8a875]">
            {career.heading[1]}
          </span>
        </h2>
      </Reveal>

      <div className="mt-20 flex flex-col lg:mt-28 lg:flex-row">
        {career.steps.map((step, index) => (
          <Reveal
            key={step}
            delay={index * 0.09}
            y={0}
            className="flex flex-1 items-center justify-between gap-4 border-b border-white/10 py-5 first:pt-0 last:border-b-0 lg:flex-col lg:items-start lg:justify-start lg:gap-8 lg:border-b-0 lg:border-l lg:border-white/10 lg:py-2 lg:pl-6 lg:first:border-l-0 lg:first:pl-0"
          >
            <span className="font-mono text-[10px] text-white/35">
              {String(index + 1).padStart(2, "0")}
            </span>
            <span className="text-sm tracking-[0.2em] text-white/75 lg:text-[0.95rem]">
              {step}
            </span>
          </Reveal>
        ))}
      </div>

      <Reveal
        delay={0.35}
        className="mt-20 flex flex-wrap gap-x-10 gap-y-2 lg:mt-24"
      >
        {career.statements.map((line) => (
          <p key={line} className="text-lg text-white/60 sm:text-xl">
            {line}
          </p>
        ))}
      </Reveal>
    </ChapterShell>
  );
}
