"use client";

import { useRef, useState } from "react";
import {
  motion,
  useMotionValueEvent,
  useScroll,
  useTransform,
  type MotionValue,
} from "framer-motion";
import { future } from "@/data/future";
import { cn } from "@/lib/utils";
import { Kicker } from "../Chapter";
import { useCrossfadeOpacity } from "../hooks/useCrossfadeOpacity";
import { SecretReveal } from "../SecretReveal";

const { future: journey, easterEggs } = future;
const milestones = journey.milestones;

function TimelineFrame({
  milestone,
  index,
  total,
  progress,
}: {
  milestone: (typeof milestones)[number];
  index: number;
  total: number;
  progress: MotionValue<number>;
}) {
  const opacity = useCrossfadeOpacity(progress, index, total, 0.045);
  const isFirst = index === 0;
  const start = index / total;
  const inStart = Math.max(start - 0.015, 0);
  const inEnd = start + 0.045;
  const y = useTransform(progress, [inStart, inEnd], [isFirst ? 0 : 22, 0]);
  // Every frame occupies the same absolute inset-0 box, so CSS opacity alone
  // leaves invisible frames intercepting hover/click for whichever frame is
  // actually showing. Only the first frame carries a real interactive
  // element (the SecretReveal below), so it's the only one that needs its
  // hit-testing tied to its own visibility; the rest are pure text.
  const pointerEvents = useTransform(opacity, (value) =>
    value > 0.5 ? "auto" : "none",
  );

  const year = (
    <span className="font-mono text-[17vw] font-light leading-none text-[#edeceb] sm:text-[10vw] lg:text-[6.5vw]">
      {milestone.year}
    </span>
  );

  return (
    <motion.div
      style={{ opacity, y, pointerEvents: isFirst ? pointerEvents : "none" }}
      className="absolute inset-0 flex flex-col items-start justify-center"
    >
      {isFirst ? (
        <SecretReveal message={easterEggs.yearsBeforeResult}>
          {year}
        </SecretReveal>
      ) : (
        year
      )}
      <span className="fa-serif-em mt-3 text-2xl text-[#c8a875] sm:text-3xl">
        {milestone.label}
      </span>
      <span className="mt-4 max-w-sm text-sm text-white/45">
        {milestone.caption}
      </span>
    </motion.div>
  );
}

export function FutureChapter() {
  const sectionRef = useRef<HTMLElement | null>(null);
  const { scrollYProgress } = useScroll({
    target: sectionRef,
    offset: ["start start", "end end"],
  });
  const [activeIndex, setActiveIndex] = useState(0);

  useMotionValueEvent(scrollYProgress, "change", (value) => {
    setActiveIndex(
      Math.min(milestones.length - 1, Math.floor(value * milestones.length)),
    );
  });

  const progressWidth = useTransform(scrollYProgress, [0, 1], ["0%", "100%"]);
  const washOpacity = useTransform(scrollYProgress, [0, 1], [0, 0.14]);

  return (
    <section
      id="future"
      ref={sectionRef}
      className="relative"
      style={{ height: `${milestones.length * 68}vh` }}
    >
      <div className="sticky top-0 flex h-screen w-full flex-col justify-center overflow-hidden px-6 sm:px-10 lg:px-24">
        <motion.div
          aria-hidden
          style={{ opacity: washOpacity }}
          className="pointer-events-none absolute inset-0"
        >
          <div className="absolute inset-0 bg-[radial-gradient(80%_60%_at_50%_40%,rgba(200,168,117,1),transparent_70%)]" />
        </motion.div>

        <Kicker>{journey.kicker}</Kicker>
        <p className="mb-8 max-w-xs text-sm text-white/40 lg:mb-12">
          {journey.statements.join(" ")}
        </p>

        <div className="relative h-[38vh] w-full sm:h-[32vh]">
          {milestones.map((milestone, index) => (
            <TimelineFrame
              key={milestone.year}
              milestone={milestone}
              index={index}
              total={milestones.length}
              progress={scrollYProgress}
            />
          ))}
        </div>

        <div className="relative mt-16 lg:mt-20">
          <div className="h-px w-full bg-white/10">
            <motion.div
              style={{ width: progressWidth }}
              className="h-px bg-[#c8a875]"
            />
          </div>
          <div className="mt-4 flex justify-between">
            {milestones.map((milestone, index) => (
              <span
                key={milestone.year}
                className={cn(
                  "font-mono text-[10px] tracking-wide transition-colors duration-500",
                  index === activeIndex ? "text-[#c8a875]" : "text-white/35",
                )}
              >
                {milestone.year}
              </span>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
