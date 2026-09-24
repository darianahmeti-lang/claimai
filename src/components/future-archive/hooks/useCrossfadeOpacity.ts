"use client";

import { useTransform, type MotionValue } from "framer-motion";

const EDGE_PAD = 0.015;
// Deliberately outside [0,1] so the edge frame's ramp is already fully
// resolved before scrollYProgress ever reaches it — see note below.
const BEFORE_RANGE: [number, number] = [-1, -0.9];
const AFTER_RANGE: [number, number] = [1.9, 2];

/**
 * Opacity for one frame in a scroll-scrubbed sequence of `total` frames,
 * each owning the range [index/total, (index+1)/total] with a short
 * crossfade ramp at its edges.
 *
 * Built from two independent, unambiguous 2-point ramps combined with
 * `min` rather than one 4-point [in, in, out, out] array — a 4-point
 * array whose first two (or last two) output values repeat was observed
 * to occasionally clamp to the wrong end in this framer-motion version
 * once scrollYProgress reached its own [0,1] boundary. Two-point ramps
 * have only one possible clamp value on each side, so there's no
 * ambiguity to trigger that.
 */
export function useCrossfadeOpacity(
  progress: MotionValue<number>,
  index: number,
  total: number,
  ramp = 0.035,
): MotionValue<number> {
  const start = index / total;
  const end = (index + 1) / total;
  const isFirst = index === 0;
  const isLast = index === total - 1;

  const fadeInRange: [number, number] = isFirst
    ? BEFORE_RANGE
    : [Math.max(start - EDGE_PAD, 0), start + ramp];
  const fadeOutRange: [number, number] = isLast
    ? AFTER_RANGE
    : [end - ramp, Math.min(end + EDGE_PAD, 1)];

  const fadeIn = useTransform(progress, fadeInRange, [0, 1]);
  const fadeOut = useTransform(progress, fadeOutRange, [1, 0]);

  return useTransform([fadeIn, fadeOut], (values) =>
    Math.min(...(values as number[])),
  );
}
