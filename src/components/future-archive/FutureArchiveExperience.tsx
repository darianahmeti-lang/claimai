"use client";

import { useEffect, useState } from "react";
import { future } from "@/data/future";
import { ChapterNav, MobileChapterIndicator } from "./ChapterNav";
import { CustomCursor } from "./CustomCursor";
import { OpeningSequence } from "./OpeningSequence";
import { SoundToggle } from "./SoundToggle";
import { ArchiveChapter } from "./chapters/ArchiveChapter";
import { CareerChapter } from "./chapters/CareerChapter";
import { FamilyChapter } from "./chapters/FamilyChapter";
import { FreedomChapter } from "./chapters/FreedomChapter";
import { FutureChapter } from "./chapters/FutureChapter";
import { GarageChapter } from "./chapters/GarageChapter";
import { IdentityChapter } from "./chapters/IdentityChapter";
import { ResidenceChapter } from "./chapters/ResidenceChapter";
import { ZurichChapter } from "./chapters/ZurichChapter";

export function FutureArchiveExperience() {
  const [entered, setEntered] = useState(false);

  useEffect(() => {
    // A quiet marker for anyone curious enough to open the console.
    console.log(
      "%cYou found this. Good. Curiosity is part of the discipline.",
      "color:#c8a875;font-size:12px;letter-spacing:0.15em;",
    );
  }, []);

  return (
    <div className="fa-root fa-no-cursor fa-scrollbar min-h-screen w-full">
      <div aria-hidden className="fa-grain" />
      <div aria-hidden className="fa-vignette" />

      <CustomCursor />
      <ChapterNav visible={entered} />
      <MobileChapterIndicator visible={entered} />
      <SoundToggle visible={entered} />

      <OpeningSequence onEnter={() => setEntered(true)} />

      <main>
        <IdentityChapter />
        <FreedomChapter />
        <CareerChapter />
        <ZurichChapter />
        <ResidenceChapter />
        <GarageChapter />
        <FamilyChapter />
        <FutureChapter />
        <ArchiveChapter />
      </main>

      <span className="sr-only">{future.person.projectName}</span>
    </div>
  );
}
