"use client";

import { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";
import { usePrefersReducedMotion } from "./hooks/usePrefersReducedMotion";

/**
 * A slowly rotating icosahedron, hand-drawn on a 2D canvas.
 *
 * This intentionally isn't Three.js / react-three-fiber: an abstract
 * wireframe object is ~150 lines of projection math, and skipping the
 * ~600KB WebGL dependency keeps this experience's bundle light, per the
 * brief's own "don't add libraries just because they're popular" rule.
 */

const PHI = (1 + Math.sqrt(5)) / 2;

const RAW_VERTICES: Array<[number, number, number]> = [
  [-1, PHI, 0],
  [1, PHI, 0],
  [-1, -PHI, 0],
  [1, -PHI, 0],
  [0, -1, PHI],
  [0, 1, PHI],
  [0, -1, -PHI],
  [0, 1, -PHI],
  [PHI, 0, -1],
  [PHI, 0, 1],
  [-PHI, 0, -1],
  [-PHI, 0, 1],
];

const VERTICES = RAW_VERTICES.map(([x, y, z]) => {
  const length = Math.hypot(x, y, z);
  return [x / length, y / length, z / length] as [number, number, number];
});

const EDGES: Array<[number, number]> = [
  [0, 1],
  [0, 5],
  [0, 7],
  [0, 10],
  [0, 11],
  [1, 5],
  [1, 7],
  [1, 8],
  [1, 9],
  [2, 3],
  [2, 4],
  [2, 6],
  [2, 10],
  [2, 11],
  [3, 4],
  [3, 6],
  [3, 8],
  [3, 9],
  [4, 5],
  [4, 9],
  [4, 11],
  [5, 9],
  [5, 11],
  [6, 7],
  [6, 8],
  [6, 10],
  [7, 8],
  [7, 10],
  [8, 9],
  [10, 11],
];

export function WireframeArchive({
  className,
  tone = "237,236,235",
}: {
  className?: string;
  /** "r,g,b" — the alpha channel is computed per-edge from depth. */
  tone?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const reducedMotion = usePrefersReducedMotion();

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let width = 0;
    let height = 0;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      width = rect.width;
      height = rect.height;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = width * dpr;
      canvas.height = height * dpr;
    };
    resize();

    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(canvas);

    let inView = true;
    const intersectionObserver = new IntersectionObserver(
      (entries) => {
        inView = entries[0]?.isIntersecting ?? true;
      },
      { threshold: 0.02 },
    );
    intersectionObserver.observe(canvas);

    const targetTilt = { x: 0, y: 0 };
    const currentTilt = { x: 0, y: 0 };
    const onMouseMove = (event: MouseEvent) => {
      targetTilt.x = (event.clientY / window.innerHeight - 0.5) * 0.6;
      targetTilt.y = (event.clientX / window.innerWidth - 0.5) * 0.6;
    };
    window.addEventListener("mousemove", onMouseMove, { passive: true });

    let angleX = 0.4;
    let angleY = 0.6;
    let frameId = 0;
    let lastTime = performance.now();

    const draw = (time: number) => {
      frameId = requestAnimationFrame(draw);
      const dt = Math.min((time - lastTime) / 1000, 0.05);
      lastTime = time;
      if (!inView || document.hidden) return;

      const spinSpeed = reducedMotion ? 0.01 : 0.09;
      angleY += dt * spinSpeed;
      angleX += dt * spinSpeed * 0.4;
      currentTilt.x += (targetTilt.x - currentTilt.x) * 0.03;
      currentTilt.y += (targetTilt.y - currentTilt.y) * 0.03;

      const rotX = angleX + currentTilt.x;
      const rotY = angleY + currentTilt.y;
      const cosX = Math.cos(rotX);
      const sinX = Math.sin(rotX);
      const cosY = Math.cos(rotY);
      const sinY = Math.sin(rotY);

      const scale = Math.min(width, height) * 0.34;
      const fov = 3.2;
      const projected = VERTICES.map(([x, y, z]) => {
        const x1 = x * cosY - z * sinY;
        const z1 = x * sinY + z * cosY;
        const y2 = y * cosX - z1 * sinX;
        const z2 = y * sinX + z1 * cosX;
        const perspective = fov / (fov + z2);
        return {
          x: x1 * perspective * scale,
          y: y2 * perspective * scale,
          depth: z2,
        };
      });

      ctx.setTransform(dpr, 0, 0, dpr, (width * dpr) / 2, (height * dpr) / 2);
      ctx.clearRect(-width / 2, -height / 2, width, height);
      ctx.lineWidth = 1;

      for (const [a, b] of EDGES) {
        const pa = projected[a];
        const pb = projected[b];
        const avgDepth = (pa.depth + pb.depth) / 2;
        const opacity = 0.18 + ((avgDepth + 1) / 2) * 0.5;
        ctx.strokeStyle = `rgba(${tone},${opacity})`;
        ctx.beginPath();
        ctx.moveTo(pa.x, pa.y);
        ctx.lineTo(pb.x, pb.y);
        ctx.stroke();
      }
    };

    frameId = requestAnimationFrame(draw);

    return () => {
      cancelAnimationFrame(frameId);
      resizeObserver.disconnect();
      intersectionObserver.disconnect();
      window.removeEventListener("mousemove", onMouseMove);
    };
  }, [reducedMotion, tone]);

  // canvas is a replaced element — "absolute inset-0" alone won't stretch it,
  // it needs an explicit block-level w-full/h-full or it falls back to its
  // 300x150 intrinsic size.
  return <canvas ref={canvasRef} aria-hidden className={cn("block h-full w-full", className)} />;
}
