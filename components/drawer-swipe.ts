import { useRef, type PointerEvent } from "react";

const RESPONSE = 0.3,
  COAST = 0.5,
  SLOP = 10,
  EDGE = 48;

// Swipe the open left-edge drawer back to its edge. It follows the finger, keeps the finger's speed when let go, and can
// be caught again while it is still moving.
export function useDrawerSwipe() {
  const drawer = useRef<HTMLDialogElement>(null);
  const frame = useRef(0);
  const at = useRef(0);
  const drag = useRef<{
    id: number;
    x: number;
    y: number;
    from: number;
    active: boolean;
    trail: { x: number; t: number }[];
  } | null>(null);

  function place(x: number) {
    const el = drawer.current;
    if (!el) return;
    at.current = x;
    const shown = x > 0 ? (x * EDGE * 0.55) / (EDGE + 0.55 * x) : x;
    el.dataset.dragging = "";
    el.style.transform = `translateX(${shown}px)`;
    el.style.setProperty(
      "--drawer-shown",
      String(Math.max(0, Math.min(1, 1 + x / el.offsetWidth))),
    );
  }
  function reset() {
    cancelAnimationFrame(frame.current);
    frame.current = 0;
    drag.current = null;
    const el = drawer.current;
    if (!el) return;
    delete el.dataset.dragging;
    el.style.removeProperty("transform");
    el.style.removeProperty("--drawer-shown");
  }
  // A critically damped spring that starts from the current position at the finger's speed (px per second).
  function settle(target: number, velocity: number) {
    const done = () => {
      if (target) drawer.current?.close();
      reset();
    };
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return done();
    const omega = (2 * Math.PI) / RESPONSE,
      offset = at.current - target,
      start = performance.now();
    const tick = (now: number) => {
      const t = Math.max(0, now - start) / 1000;
      const left = (offset + (velocity + omega * offset) * t) * Math.exp(-omega * t);
      if (t > RESPONSE && Math.abs(left) < 0.5) return done();
      place(target + left);
      frame.current = requestAnimationFrame(tick);
    };
    frame.current = requestAnimationFrame(tick);
  }
  function release(e: PointerEvent) {
    const d = drag.current;
    if (d?.id !== e.pointerId) return;
    drag.current = null;
    if (!d.active) return;
    const first = d.trail.find((p) => e.timeStamp - p.t < 100),
      last = d.trail.at(-1)!;
    const velocity =
      first && last.t > first.t ? ((last.x - first.x) / (last.t - first.t)) * 1000 : 0;
    const width = drawer.current!.offsetWidth;
    // Where the flick would coast to decides it, not where the finger let go.
    settle(at.current + velocity * COAST < -width / 2 ? -width : 0, velocity);
  }
  return {
    drawer,
    reset,
    handlers: {
      onPointerDown(e: PointerEvent) {
        if (
          e.pointerType === "mouse" ||
          drag.current ||
          (e.target === drawer.current && e.clientX > drawer.current!.offsetWidth)
        )
          return;
        const moving = frame.current !== 0;
        cancelAnimationFrame(frame.current);
        frame.current = 0;
        drag.current = {
          id: e.pointerId,
          x: e.clientX,
          y: e.clientY,
          from: at.current,
          active: moving,
          trail: [],
        };
      },
      onPointerMove(e: PointerEvent) {
        const d = drag.current;
        if (d?.id !== e.pointerId) return;
        const dx = e.clientX - d.x;
        if (!d.active) {
          if (Math.abs(e.clientY - d.y) > Math.max(SLOP, Math.abs(dx))) {
            drag.current = null;
            return;
          }
          if (Math.abs(dx) < SLOP) return;
          d.active = true;
          d.x = e.clientX;
          d.from = new DOMMatrix(getComputedStyle(drawer.current!).transform).m41;
          drawer.current!.setPointerCapture(e.pointerId);
        }
        d.trail.push({ x: e.clientX, t: e.timeStamp });
        if (d.trail.length > 12) d.trail.shift();
        place(d.from + e.clientX - d.x);
      },
      onPointerUp: release,
      onPointerCancel: release,
    },
  };
}
