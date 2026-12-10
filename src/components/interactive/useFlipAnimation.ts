import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";

const MOVE_DURATION_MS = 450;
const ENTER_DURATION_MS = 350;
const PULSE_DURATION_MS = 500;
const EASING = "cubic-bezier(0.2, 0.8, 0.2, 1)";

type Point = { readonly x: number; readonly y: number };

/**
 * FLIP animation for keyed children of `containerRef`.
 *
 * Mark animated elements with `data-flip-key="<stable id>"`. After every change
 * of `trigger`, elements whose key existed before slide from their old
 * position, new keys fade in, and `data-flip-pulse` elements pulse once.
 * Positions are relative to the container, so page scroll does not count as
 * movement. Respects `prefers-reduced-motion`.
 */
export function useFlipAnimation(
  containerRef: RefObject<HTMLElement | null>,
  trigger: unknown
): void {
  const previous = useRef<Map<string, Point> | null>(null);

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const elements = Array.from(
      container.querySelectorAll<HTMLElement>("[data-flip-key]")
    );
    const current = measure(container, elements);
    const before = previous.current;
    previous.current = current;

    if (before === null || prefersReducedMotion()) return;

    for (const element of elements) {
      animateElement(element, before, current);
    }
  }, [trigger]);
}

function measure(
  container: HTMLElement,
  elements: readonly HTMLElement[]
): Map<string, Point> {
  const origin = container.getBoundingClientRect();
  return new Map(
    elements.map(element => {
      const rect = element.getBoundingClientRect();
      const point = { x: rect.left - origin.left, y: rect.top - origin.top };
      return [element.dataset.flipKey ?? "", point] as const;
    })
  );
}

function animateElement(
  element: HTMLElement,
  before: Map<string, Point>,
  current: Map<string, Point>
): void {
  const key = element.dataset.flipKey ?? "";
  const from = before.get(key);
  const to = current.get(key);

  if (from && to) {
    const dx = from.x - to.x;
    const dy = from.y - to.y;
    if (dx !== 0 || dy !== 0) {
      element.animate(
        [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }],
        { duration: MOVE_DURATION_MS, easing: EASING }
      );
    }
  } else {
    element.animate(
      [
        { opacity: 0, transform: "scale(0.85)" },
        { opacity: 1, transform: "none" },
      ],
      { duration: ENTER_DURATION_MS, easing: EASING }
    );
  }

  if (element.dataset.flipPulse !== undefined) {
    element.animate(
      [
        { boxShadow: "0 0 0 0 var(--accent)" },
        { boxShadow: "0 0 0 6px transparent" },
      ],
      { duration: PULSE_DURATION_MS, delay: MOVE_DURATION_MS / 2 }
    );
  }
}

function prefersReducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
