"use client";

import Image from "next/image";
import { cn } from "@/lib/utils";

/**
 * Renders a real photograph when `src` is set, otherwise a tasteful dark
 * placeholder panel — so every chapter looks intentional even before real
 * photography is dropped into /public/future-archive/.
 */
export function ArchiveImage({
  src,
  alt,
  caption,
  className,
  sweep = false,
  priority = false,
}: {
  src?: string;
  alt: string;
  caption?: string;
  className?: string;
  sweep?: boolean;
  priority?: boolean;
}) {
  return (
    <div
      className={cn("group relative overflow-hidden bg-[#0d0d10]", className)}
    >
      {src ? (
        <Image
          src={src}
          alt={alt}
          fill
          priority={priority}
          sizes="(min-width: 1024px) 60vw, 100vw"
          className="object-cover"
        />
      ) : (
        <div
          className="absolute inset-0"
          style={{
            background:
              "radial-gradient(120% 90% at 20% 0%, rgba(200,168,117,0.08) 0%, rgba(13,13,16,0) 45%), linear-gradient(155deg, #131317 0%, #0a0a0c 55%, #0d0d10 100%)",
          }}
        />
      )}

      {sweep ? (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 -translate-x-full bg-gradient-to-r from-transparent via-white/[0.06] to-transparent transition-transform duration-[1400ms] ease-out group-hover:translate-x-full"
        />
      ) : null}

      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 ring-1 ring-inset ring-white/[0.06]"
      />

      {caption ? (
        <span className="absolute bottom-4 left-4 font-mono text-[9px] tracking-[0.2em] text-white/35">
          {caption}
        </span>
      ) : null}
    </div>
  );
}
