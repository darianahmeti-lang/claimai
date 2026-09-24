"use client";

import { useRef } from "react";
import {
  motion,
  useScroll,
  useTransform,
  type MotionValue,
} from "framer-motion";
import { future } from "@/data/future";
import { Kicker } from "../Chapter";
import { useCrossfadeOpacity } from "../hooks/useCrossfadeOpacity";

const { freedom } = future;

const FRAMES: string[][] = [
  [...freedom.heading],
  ...freedom.sequence.map((word) => [word]),
];

function FreedomFrame({
  lines,
  index,
  total,
  progress,
}: {
  lines: string[];
  index: number;
  total: number;
  progress: MotionValue<number>;
}) {
  const opacity = useCrossfadeOpacity(progress, index, total);
  const isFirst = index === 0;
  const start = index / total;
  const inStart = Math.max(start - 0.015, 0);
  const inEnd = start + 0.035;
  const y = useTransform(progress, [inStart, inEnd], [isFirst ? 0 : 28, 0]);

  return (
    <motion.div
      style={{ opacity, y }}
      className="pointer-events-none absolute inset-0 flex flex-col items-start justify-center"
    >
      {lines.map((line) => (
        <span
          key={line}
          className="text-[15vw] font-light uppercase leading-[0.88] tracking-tight text-[#edeceb] sm:text-[11vw] lg:text-[7.5vw]"
        >
          {line}
        </span>
      ))}
    </motion.div>
  );
}

export function FreedomChapter() {
  const sectionRef = useRef<HTMLElement | null>(null);
  const { scrollYProgress } = useScroll({
    target: sectionRef,
    offset: ["start start", "end end"],
  });

  const statementsOpacity = useTransform(scrollYProgress, [0.88, 0.97], [0, 1]);
  const statementsY = useTransform(scrollYProgress, [0.88, 0.97], [16, 0]);

  return (
    <section
      id="freedom"
      ref={sectionRef}
      className="relative"
      style={{ height: `${FRAMES.length * 62}vh` }}
    >
      <div className="sticky top-0 flex h-screen w-full flex-col justify-center overflow-hidden px-6 sm:px-10 lg:px-24">
        <Kicker>{freedom.kicker}</Kicker>

        <div className="relative h-[34vh] w-full sm:h-[30vh]">
          {FRAMES.map((lines, index) => (
            <FreedomFrame
              key={lines.join("-")}
              lines={lines}
              index={index}
              total={FRAMES.length}
              progress={scrollYProgress}
            />
          ))}
        </div>

        <motion.div
          style={{ opacity: statementsOpacity, y: statementsY }}
          className="mt-14 max-w-md space-y-2 lg:mt-20"
        >
          {freedom.statements.map((line) => (
            <p key={line} className="text-lg text-white/60 sm:text-xl">
              {line}
            </p>
          ))}
        </motion.div>
      </div>
    </section>
  );
}
