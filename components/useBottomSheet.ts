"use client";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type AnimationEvent as ReactAnimationEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";

const CLOSE_FALLBACK_MS = 450; // if animationend/transitionend never arrives (e.g. reduced motion)
const DISTANCE_TO_CLOSE = 0.28; // fraction of the sheet height
const FLICK_VELOCITY = 0.55; // px/ms downwards

/**
 * Native-feeling bottom sheet behaviour for sheets that are mounted only while open:
 * - requestClose() plays the exit animation, then calls onClose (unmount);
 * - drag the handle/header down to close: follows the finger 1:1 (transform only, no React renders
 *   while dragging), closes past 28% of the height or on a quick flick, otherwise springs back.
 */
export function useBottomSheet(onClose: () => void) {
  const sheetRef = useRef<HTMLDivElement>(null);
  const backdropRef = useRef<HTMLButtonElement>(null);
  const [closing, setClosing] = useState(false);
  const closingRef = useRef(false);
  const fallback = useRef<number | null>(null);
  const drag = useRef<{ id: number; startY: number; dy: number; height: number; lastY: number; lastT: number; v: number; moved: boolean } | null>(null);

  // Latest onClose, callable from timers and event handlers.
  const onCloseRef = useRef(onClose);
  useLayoutEffect(() => {
    onCloseRef.current = onClose;
  });
  const done = useCallback(() => {
    if (fallback.current !== null) window.clearTimeout(fallback.current);
    fallback.current = null;
    onCloseRef.current();
  }, []);

  /** Animate out, then close. Safe to call more than once. */
  const requestClose = useCallback(() => {
    if (closingRef.current) return;
    closingRef.current = true;
    setClosing(true);
    fallback.current = window.setTimeout(done, CLOSE_FALLBACK_MS);
  }, [done]);

  useEffect(() => () => {
    if (fallback.current !== null) window.clearTimeout(fallback.current);
  }, []);

  const onAnimationEnd = (event: ReactAnimationEvent<HTMLElement>) => {
    if (closingRef.current && event.target === sheetRef.current) done();
  };

  const setDrag = (dy: number, height: number, transition: string) => {
    const sheet = sheetRef.current;
    if (!sheet) return;
    sheet.style.transition = transition;
    sheet.style.transform = dy ? `translateY(${dy}px)` : "";
    const backdrop = backdropRef.current;
    if (backdrop) {
      backdrop.style.transition = transition.replace("transform", "opacity");
      backdrop.style.opacity = dy > 0 ? String(1 - Math.min(1, dy / height) * 0.85) : "";
    }
  };

  const dragHandlers = {
    onPointerDown: (e: ReactPointerEvent<HTMLElement>) => {
      if (closingRef.current || e.button !== 0) return;
      // ≥640 px the sheet is a centred dialog: no drag-to-close there
      if (window.matchMedia("(min-width: 640px)").matches) return;
      // Buttons in the header (Close) keep working as buttons.
      if ((e.target as HTMLElement).closest("button, a, input, textarea, select")) return;
      const sheet = sheetRef.current;
      if (!sheet) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      drag.current = { id: e.pointerId, startY: e.clientY, dy: 0, height: sheet.offsetHeight, lastY: e.clientY, lastT: e.timeStamp, v: 0, moved: false };
      sheet.style.willChange = "transform"; // only while dragging
    },
    onPointerMove: (e: ReactPointerEvent<HTMLElement>) => {
      const d = drag.current;
      if (!d || d.id !== e.pointerId) return;
      const raw = e.clientY - d.startY;
      if (!d.moved && Math.abs(raw) < 4) return;
      d.moved = true;
      // Downwards follows the finger; upwards resists (rubber band).
      d.dy = raw > 0 ? raw : -Math.min(24, Math.sqrt(-raw) * 3);
      const dt = Math.max(1, e.timeStamp - d.lastT);
      d.v = d.v * 0.6 + ((e.clientY - d.lastY) / dt) * 0.4;
      d.lastY = e.clientY;
      d.lastT = e.timeStamp;
      setDrag(d.dy, d.height, "none");
    },
    onPointerUp: (e: ReactPointerEvent<HTMLElement>) => endDrag(e.pointerId, false),
    onPointerCancel: (e: ReactPointerEvent<HTMLElement>) => endDrag(e.pointerId, true),
  };

  function endDrag(pointerId: number, cancelled: boolean) {
    const d = drag.current;
    if (!d || d.id !== pointerId) return;
    drag.current = null;
    const sheet = sheetRef.current;
    if (sheet) sheet.style.willChange = "";
    if (!d.moved) return;
    const shouldClose = !cancelled && (d.dy > d.height * DISTANCE_TO_CLOSE || (d.v > FLICK_VELOCITY && d.dy > 12));
    if (shouldClose) {
      // Continue from where the finger left it, at a speed that matches the flick.
      closingRef.current = true;
      const remaining = d.height - d.dy;
      const ms = Math.round(Math.min(260, Math.max(140, remaining / Math.max(d.v, 1.2))));
      setDrag(d.height + 24, d.height, `transform ${ms}ms cubic-bezier(0.2, 0.7, 0.4, 1)`);
      fallback.current = window.setTimeout(done, ms + 40);
    } else {
      setDrag(0, d.height, "transform 320ms cubic-bezier(0.25, 1.35, 0.4, 1)");
      window.setTimeout(() => sheetRef.current && (sheetRef.current.style.transition = ""), 340);
    }
  }

  return { sheetRef, backdropRef, closing, requestClose, onAnimationEnd, dragHandlers };
}
