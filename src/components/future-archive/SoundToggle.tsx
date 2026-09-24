"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

interface AmbientRig {
  ctx: AudioContext;
  masterGain: GainNode;
  stoppables: OscillatorNode[];
}

function getAudioContextConstructor(): typeof AudioContext | undefined {
  if (typeof window === "undefined") return undefined;
  const withWebkit = window as Window & {
    webkitAudioContext?: typeof AudioContext;
  };
  return window.AudioContext ?? withWebkit.webkitAudioContext;
}

/**
 * A synthesized, license-free ambient drone — three soft detuned sine
 * tones through a slowly modulated low-pass filter. No audio asset
 * required, and nothing plays until the user explicitly opts in.
 */
export function SoundToggle({ visible }: { visible: boolean }) {
  const [on, setOn] = useState(false);
  const rigRef = useRef<AmbientRig | null>(null);

  const start = useCallback(() => {
    if (rigRef.current) return;
    const Ctor = getAudioContextConstructor();
    if (!Ctor) return;
    const ctx = new Ctor();

    const masterGain = ctx.createGain();
    masterGain.gain.value = 0;
    masterGain.connect(ctx.destination);

    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = 700;
    filter.Q.value = 0.4;
    filter.connect(masterGain);

    const frequencies = [55, 110.5, 165.2];
    const oscillators = frequencies.map((frequency) => {
      const osc = ctx.createOscillator();
      osc.type = "sine";
      osc.frequency.value = frequency;
      const gain = ctx.createGain();
      gain.gain.value = 1 / frequencies.length;
      osc.connect(gain);
      gain.connect(filter);
      osc.start();
      return osc;
    });

    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.045;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 180;
    lfo.connect(lfoGain);
    lfoGain.connect(filter.frequency);
    lfo.start();

    masterGain.gain.linearRampToValueAtTime(0.045, ctx.currentTime + 3.2);

    rigRef.current = { ctx, masterGain, stoppables: [...oscillators, lfo] };
  }, []);

  const stop = useCallback(() => {
    const rig = rigRef.current;
    if (!rig) return;
    rig.masterGain.gain.linearRampToValueAtTime(0, rig.ctx.currentTime + 1.2);
    window.setTimeout(() => {
      rig.stoppables.forEach((node) => node.stop());
      void rig.ctx.close();
    }, 1300);
    rigRef.current = null;
  }, []);

  useEffect(() => stop, [stop]);

  const toggle = () => {
    setOn((prev) => {
      const next = !prev;
      if (next) start();
      else stop();
      return next;
    });
  };

  return (
    <button
      type="button"
      onClick={toggle}
      data-cursor
      aria-pressed={on}
      className={cn(
        "fixed bottom-6 right-6 z-40 flex items-center gap-2 text-[10px] tracking-[0.25em] text-white/45 transition-all duration-500 hover:text-white/80",
        visible
          ? "pointer-events-auto opacity-100"
          : "pointer-events-none opacity-0",
      )}
    >
      <span
        className={cn(
          "h-1.5 w-1.5 rounded-full transition-colors",
          on ? "bg-[#c8a875]" : "bg-white/30",
        )}
      />
      {on ? "SOUND ON" : "SOUND OFF"}
    </button>
  );
}
