import { useCallback, useRef, type PointerEvent } from "react";

export function useSpotlight<T extends HTMLElement = HTMLDivElement>() {
  const elementRef = useRef<T | null>(null);
  const frameRef = useRef<number | null>(null);

  const onPointerMove = useCallback((event: PointerEvent<T>) => {
    const el = elementRef.current;
    if (!el || frameRef.current !== null) return;
    const clientX = event.clientX;
    const clientY = event.clientY;
    frameRef.current = window.requestAnimationFrame(() => {
      frameRef.current = null;
      const rect = el.getBoundingClientRect();
      el.style.setProperty("--spot-x", `${clientX - rect.left}px`);
      el.style.setProperty("--spot-y", `${clientY - rect.top}px`);
    });
  }, []);

  return { elementRef, onPointerMove };
}
