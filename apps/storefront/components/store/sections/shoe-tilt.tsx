"use client";

import { useRef, type ReactNode } from "react";

/**
 * Tilts a shoe toward the pointer, as if it were picked up off the shelf to
 * look at. Pure decoration: the link around it works the same without it, and
 * nothing moves for visitors who ask for less motion (see `.shoe-tilt` in
 * themes.css).
 */
export function ShoeTilt({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLSpanElement>(null);
  const frame = useRef(0);

  const move = (event: React.PointerEvent) => {
    if (event.pointerType === "touch") return;
    const node = ref.current;
    if (!node) return;
    const box = node.getBoundingClientRect();
    const x = (event.clientX - box.left) / box.width - 0.5;
    const y = (event.clientY - box.top) / box.height - 0.5;
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      node.style.setProperty("--tilt-x", `${(-y * 14).toFixed(2)}deg`);
      node.style.setProperty("--tilt-y", `${(x * 18).toFixed(2)}deg`);
      node.style.setProperty("--lift", "1");
    });
  };
  const reset = () => {
    cancelAnimationFrame(frame.current);
    const node = ref.current;
    if (!node) return;
    node.style.setProperty("--tilt-x", "0deg");
    node.style.setProperty("--tilt-y", "0deg");
    node.style.setProperty("--lift", "0");
  };

  return (
    <span ref={ref} className="shoe-tilt" onPointerMove={move} onPointerLeave={reset}>
      {children}
    </span>
  );
}
