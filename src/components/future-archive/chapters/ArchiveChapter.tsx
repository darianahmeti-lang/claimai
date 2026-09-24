"use client";

import { useRef } from "react";
import {
  motion,
  useScroll,
  useTransform,
  type MotionValue,
} from "framer-motion";
import { future } from "@/data/future";
import { useCrossfadeOpacity } from "../hooks/useCrossfadeOpacity";
import { WireframeArchive } from "../WireframeArchive";

const { archive } = future;
const LINES: readonly string[] = archive.lines;

function FinalFrame({
  line,
  index,
  total,
  progress,
  emphasis,
}: {
  line: string;
  index: number;
  total: number;
  progress: MotionValue<number>;
  emphasis: boolean;
}) {
  const opacity = useCrossfadeOpacity(progress, index, total, 0.05);

  return (
    <motion.div
      style={{ opacity }}
      className="pointer-events-none absolute inset-0 flex items-center justify-center px-6 text-center"
    >
      <p
        className={
          emphasis
            ? "fa-serif-em text-4xl text-[#c8a875] sm:text-6xl lg:text-7xl"
            : "max-w-3xl text-2xl font-light leading-snug text-[#edeceb] sm:text-4xl lg:text-5xl"
        }
      >
        {line}
      </p>
    </motion.div>
  );
}

export function ArchiveChapter() {
  const sectionRef = useRef<HTMLElement | null>(null);
  const { scrollYProgress } = useScroll({
    target: sectionRef,
    offset: ["start start", "end end"],
  });
  const darkness = useTransform(scrollYProgress, [0, 1], [0, 0.55]);
  const wireframeOpacity = useTransform(
    scrollYProgress,
    [0, 0.5, 1],
    [0, 0.18, 0.04],
  );

  return (
    <section
      id="archive"
      ref={sectionRef}
      className="relative bg-[#07070a]"
      style={{ height: `${LINES.length * 60}vh` }}
    >
      <div className="sticky top-0 h-screen w-full overflow-hidden">
        <motion.div
          style={{ opacity: wireframeOpacity }}
          className="absolute inset-0"
        >
          <WireframeArchive className="h-full w-full" />
        </motion.div>

        <motion.div
          aria-hidden
          style={{ opacity: darkness }}
          className="pointer-events-none absolute inset-0 bg-black"
        />

        <p className="fa-eyebrow absolute left-6 top-8 sm:left-10 sm:top-10 lg:left-24 lg:top-12">
          {archive.kicker}
        </p>

        {LINES.map((line, index) => (
          <FinalFrame
            key={line}
            line={line}
            index={index}
            total={LINES.length}
            progress={scrollYProgress}
            emphasis={line === "DARIAN"}
          />
        ))}

        <p className="absolute bottom-8 left-1/2 -translate-x-1/2 text-[10px] tracking-[0.3em] text-white/25 sm:bottom-10">
          ARCHIVE / END
        </p>
      </div>
    </section>
  );
}
