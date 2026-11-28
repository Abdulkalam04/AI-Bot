"use client";
import { useEffect, useEffectEvent, useState } from "react";
import styles from "./Toast.module.css";

export type ToastState = { message: string; actionLabel?: string; onAction?: () => void };

const EXIT_MS = 220;

export default function Toast({ toast, onDismiss }: { toast: ToastState | null; onDismiss: () => void }) {
  // Keep showing the last toast while it animates out after `toast` becomes null.
  const [shown, setShown] = useState<ToastState | null>(toast);
  if (toast && toast !== shown) setShown(toast);
  const leaving = !toast && !!shown;

  // useEffectEvent: the timer only restarts when the toast changes, not on every parent render.
  const dismiss = useEffectEvent(() => onDismiss());
  const hasAction = !!toast?.onAction;

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => dismiss(), hasAction ? 6000 : 3000);
    return () => window.clearTimeout(timer);
  }, [toast, hasAction]);

  // Unmount after the exit animation (a timer, so it also works when animations are turned off).
  useEffect(() => {
    if (!leaving) return;
    const timer = window.setTimeout(() => setShown(null), EXIT_MS);
    return () => window.clearTimeout(timer);
  }, [leaving]);

  if (!shown) return null;
  return (
    // A new key per toast replays the enter animation when one toast replaces another.
    <div
      key={shown.message}
      className={`${styles.toast} ${leaving ? styles.leaving : ""}`}
      role="status"
      aria-live="polite"
    >
      <span>{shown.message}</span>
      {shown.onAction && !leaving && (
        <button
          type="button"
          className={styles.action}
          onClick={() => {
            shown.onAction?.();
            onDismiss();
          }}
        >
          {shown.actionLabel ?? "OK"}
        </button>
      )}
    </div>
  );
}
