"use client";
import { useEffect, useEffectEvent, type RefObject } from "react";

const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Shared modal-sheet behaviour: focus the close button on open, close on Escape,
 * trap Tab inside the panel, and give focus back to the opener on close.
 * Meant for sheets that are mounted only while open.
 */
export function useSheetDialog({
  panelRef,
  initialFocusRef,
  returnFocusRef,
  onClose,
}: {
  panelRef: RefObject<HTMLElement | null>;
  initialFocusRef: RefObject<HTMLElement | null>;
  returnFocusRef: RefObject<HTMLElement | null>;
  onClose: () => void;
}) {
  const close = useEffectEvent(() => onClose());
  const focusInitial = useEffectEvent(() => initialFocusRef.current?.focus({ preventScroll: true }));
  const returnTarget = useEffectEvent(() => returnFocusRef.current);
  const focusables = useEffectEvent(() => panelRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE));

  useEffect(() => {
    const opener = returnTarget();
    window.scrollTo(0, 0);
    focusInitial();

    const onKey = (event: KeyboardEvent) => {
      // Next.js hydrates React onto `document`, so a field's stopPropagation() can't stop this listener;
      // fields that handle Esc themselves call preventDefault() instead, and we skip those events.
      if (event.key === "Escape" && !event.defaultPrevented) {
        event.preventDefault();
        close();
        return;
      }
      if (event.key !== "Tab") return;
      const nodes = focusables();
      if (!nodes?.length) return;
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      window.scrollTo(0, 0);
      opener?.focus({ preventScroll: true });
    };
  }, []);
}
