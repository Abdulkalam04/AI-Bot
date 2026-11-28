"use client";
import { useEffect, useEffectEvent, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import styles from "./ContextPopover.module.css";
import { STRINGS } from "@/lib/strings";
import type { ChatContextValue } from "@/lib/types";

export type ContextValue = ChatContextValue;

const OPTIONS: ContextValue[] = [
  { label: STRINGS.today, iso: "today" },
  { label: STRINGS.tomorrow, iso: "tomorrow" },
  { label: STRINGS.thisWeekend, iso: "weekend" },
  { label: STRINGS.nextWeek, iso: "next-week" },
];

type Props = {
  value: ContextValue;
  anchorRef: RefObject<HTMLButtonElement | null>;
  onSelect: (value: ContextValue) => void;
  onClose: () => void;
};

/** Render only while open (`{open && <ContextPopover … />}`) so its state starts fresh each time. */
export default function ContextPopover({ value, anchorRef, onSelect, onClose }: Props) {
  const [pickDate, setPickDate] = useState(false);
  const [active, setActive] = useState(() => Math.max(0, OPTIONS.findIndex((item) => item.iso === value.iso)));
  const panel = useRef<HTMLDivElement>(null);

  // Always the latest onClose, without re-running the effect when the parent re-renders.
  const close = useEffectEvent(() => onClose());
  const isOutside = useEffectEvent((target: Node) => !panel.current?.contains(target) && !anchorRef.current?.contains(target));
  const focusAnchor = useEffectEvent(() => anchorRef.current?.focus());

  useEffect(() => {
    panel.current?.querySelectorAll<HTMLButtonElement>('[role="option"]')[0]?.focus();

    const onOutside = (event: PointerEvent) => {
      if (isOutside(event.target as Node)) close();
    };
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        event.preventDefault();
        close();
        focusAnchor();
      }
    };
    document.addEventListener("pointerdown", onOutside);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onOutside);
      document.removeEventListener("keydown", onKey);
    };
  }, []);

  const move = (direction: number) => {
    const next = (active + direction + OPTIONS.length + 1) % (OPTIONS.length + 1);
    setActive(next);
    const buttons = panel.current?.querySelectorAll<HTMLButtonElement>('[role="option"]');
    buttons?.[next]?.focus();
  };

  const onPanelKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      move(event.key === "ArrowDown" ? 1 : -1);
    }
  };

  const selectDate = (iso: string) => {
    if (!iso) return;
    const date = new Date(`${iso}T12:00:00`);
    const label = date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
    onSelect({ label, iso });
  };

  return (
    <div ref={panel} className={styles.popover} role="listbox" aria-label="Conversation context" onKeyDown={onPanelKey}>
      {OPTIONS.map((option) => (
        <button
          key={option.iso}
          role="option"
          aria-selected={value.iso === option.iso}
          className={`${styles.option} ${value.iso === option.iso ? styles.selected : ""}`}
          onClick={() => onSelect(option)}
        >
          {option.label}
        </button>
      ))}
      <button
        role="option"
        aria-selected={false}
        className={styles.option}
        onClick={() => setPickDate(true)}
      >
        {STRINGS.pickDate}
      </button>
      {pickDate && (
        <input
          className={styles.date}
          type="date"
          aria-label={STRINGS.pickDate}
          onChange={(event) => selectDate(event.target.value)}
        />
      )}
    </div>
  );
}
