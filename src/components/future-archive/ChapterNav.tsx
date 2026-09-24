"use client";

import { future } from "@/data/future";
import { cn } from "@/lib/utils";
import { useActiveChapter } from "./hooks/useActiveChapter";

const CHAPTER_IDS = future.nav.map((item) => item.id);

function scrollToChapter(id: string) {
  document
    .getElementById(id)
    ?.scrollIntoView({ behavior: "smooth", block: "start" });
}

export function ChapterNav({ visible }: { visible: boolean }) {
  const activeId = useActiveChapter(CHAPTER_IDS);

  return (
    <nav
      aria-label="Chapters"
      className={cn(
        "fixed left-7 top-1/2 z-40 hidden -translate-y-1/2 flex-col gap-4 transition-opacity duration-[1400ms] ease-out lg:flex",
        visible
          ? "pointer-events-auto opacity-100"
          : "pointer-events-none opacity-0",
      )}
    >
      {future.nav.map((item) => {
        const active = item.id === activeId;
        return (
          <button
            key={item.id}
            type="button"
            data-cursor
            onClick={() => scrollToChapter(item.id)}
            aria-current={active ? "true" : undefined}
            className="group flex items-center gap-3 text-left"
          >
            <span
              className={cn(
                "font-mono text-[10px] tabular-nums tracking-[0.1em] transition-colors duration-500",
                active
                  ? "text-[#c8a875]"
                  : "text-white/35 group-hover:text-white/70",
              )}
            >
              {item.index}
            </span>
            <span
              className={cn(
                "h-px transition-all duration-500",
                active
                  ? "w-6 bg-[#c8a875]"
                  : "w-3 bg-white/25 group-hover:w-5 group-hover:bg-white/55",
              )}
            />
            <span
              className={cn(
                "max-w-0 overflow-hidden whitespace-nowrap text-[10px] tracking-[0.28em] opacity-0 transition-all duration-500",
                "group-hover:max-w-[140px] group-hover:opacity-100",
                active ? "text-white/85" : "text-white/50",
              )}
            >
              {item.label}
            </span>
          </button>
        );
      })}
    </nav>
  );
}

export function MobileChapterIndicator({ visible }: { visible: boolean }) {
  const activeId = useActiveChapter(CHAPTER_IDS);
  const active =
    future.nav.find((item) => item.id === activeId) ?? future.nav[0];

  return (
    <div
      className={cn(
        "fixed left-5 top-5 z-40 flex items-center gap-2 transition-opacity duration-1000 lg:hidden",
        visible ? "opacity-100" : "opacity-0",
      )}
      aria-hidden
    >
      <span className="font-mono text-[10px] text-[#c8a875]">
        {active.index}
      </span>
      <span className="h-px w-4 bg-white/30" />
      <span className="text-[10px] tracking-[0.28em] text-white/60">
        {active.label}
      </span>
    </div>
  );
}
