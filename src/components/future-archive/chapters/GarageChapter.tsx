"use client";

import { useRef } from "react";
import { motion, useScroll, useTransform } from "framer-motion";
import { future } from "@/data/future";
import { ArchiveImage } from "../ArchiveImage";
import { Kicker, Reveal } from "../Chapter";

const { garage } = future;
type Car = (typeof garage.cars)[number];

function CarPanel({ car }: { car: Car }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const { scrollYProgress } = useScroll({
    target: ref,
    offset: ["start end", "end start"],
  });
  const imgY = useTransform(scrollYProgress, [0, 1], ["-8%", "8%"]);

  return (
    <div
      ref={ref}
      data-cursor
      data-cursor-label="VIEW"
      className="relative flex h-screen w-full items-end overflow-hidden"
    >
      <motion.div
        style={{ y: imgY }}
        className="absolute -inset-y-[8%] inset-x-0"
      >
        <ArchiveImage
          src={car.image}
          alt={`${car.make} ${car.model}`}
          sweep
          className="h-full w-full"
        />
      </motion.div>
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/75 via-black/10 to-transparent" />

      <div className="relative z-10 w-full px-6 pb-16 sm:px-10 lg:px-24 lg:pb-24">
        <p className="fa-eyebrow mb-4">GARAGE / {car.index}</p>
        <h3 className="text-[13vw] font-light leading-[0.86] tracking-tight text-[#edeceb] sm:text-[8vw] lg:text-[5.2vw]">
          {car.make}
          <br />
          <span className="fa-serif-em text-[#c8a875]">{car.model}</span>
        </h3>
        <div className="mt-6 flex flex-col gap-1 text-sm sm:flex-row sm:gap-8">
          <span className="text-white/55">{car.tagline}</span>
          <span className="text-white/35">{car.detail}</span>
        </div>
      </div>
    </div>
  );
}

export function GarageChapter() {
  return (
    <section id="garage" className="relative">
      <div className="px-6 pt-28 sm:px-10 lg:px-24">
        <Kicker>{garage.kicker}</Kicker>
      </div>

      {garage.cars.map((car) => (
        <CarPanel key={car.index} car={car} />
      ))}

      <div className="px-6 py-20 sm:px-10 lg:px-24">
        <Reveal className="max-w-lg space-y-1">
          {garage.statements.map((line) => (
            <p key={line} className="text-lg text-white/60 sm:text-xl">
              {line}
            </p>
          ))}
        </Reveal>
      </div>
    </section>
  );
}
