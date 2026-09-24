"use client";

import { useEffect, useState } from "react";
import { motion, useMotionValue, useSpring } from "framer-motion";
import { useIsCoarsePointer } from "./hooks/useIsCoarsePointer";

type Variant = "default" | "hover" | "label";

export function CustomCursor() {
  const coarse = useIsCoarsePointer();
  const x = useMotionValue(-100);
  const y = useMotionValue(-100);
  const springX = useSpring(x, { damping: 28, stiffness: 380, mass: 0.4 });
  const springY = useSpring(y, { damping: 28, stiffness: 380, mass: 0.4 });
  const [variant, setVariant] = useState<Variant>("default");
  const [label, setLabel] = useState("");
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (coarse) return;

    const move = (event: MouseEvent) => {
      x.set(event.clientX);
      y.set(event.clientY);
      setVisible(true);

      const target = event.target as HTMLElement | null;
      const interactive = target?.closest<HTMLElement>(
        "a, button, [data-cursor]",
      );
      if (!interactive) {
        setVariant("default");
        setLabel("");
        return;
      }
      const labelAttr = interactive.getAttribute("data-cursor-label");
      if (labelAttr) {
        setVariant("label");
        setLabel(labelAttr);
      } else {
        setVariant("hover");
        setLabel("");
      }
    };

    const hide = () => setVisible(false);

    window.addEventListener("mousemove", move, { passive: true });
    document.documentElement.addEventListener("mouseleave", hide);
    return () => {
      window.removeEventListener("mousemove", move);
      document.documentElement.removeEventListener("mouseleave", hide);
    };
  }, [coarse, x, y]);

  if (coarse) return null;

  const size = variant === "default" ? 6 : variant === "hover" ? 38 : 60;

  return (
    <motion.div
      aria-hidden
      className="pointer-events-none fixed left-0 top-0 z-[100]"
      style={{
        x: springX,
        y: springY,
        translateX: "-50%",
        translateY: "-50%",
        opacity: visible ? 1 : 0,
      }}
    >
      <motion.div
        animate={{
          width: size,
          height: size,
          backgroundColor:
            variant === "default" ? "#edeceb" : "rgba(237,236,235,0.02)",
          borderColor:
            variant === "default"
              ? "rgba(237,236,235,0)"
              : "rgba(237,236,235,0.55)",
        }}
        transition={{ type: "spring", damping: 24, stiffness: 280 }}
        className="flex items-center justify-center rounded-full border"
      >
        {variant === "label" ? (
          <span className="text-[8px] font-medium tracking-[0.22em] text-[#edeceb]">
            {label}
          </span>
        ) : null}
      </motion.div>
    </motion.div>
  );
}
