"use client";
import { useEffect, useRef, useState, type HTMLAttributes, type PointerEvent as ReactPointerEvent } from "react";
import { BellIcon, BellOffIcon, ChevronIcon, ClockIcon, GripIcon, PencilIcon, PlusIcon, TrashIcon } from "./Icons";
import { compareTasks, type DayItem } from "@/lib/tasks";
import styles from "./DaySheet.module.css";

type Props = {
  grab: HTMLAttributes<HTMLDivElement>;
  interactive: boolean;
  items: DayItem[];
  /** e.g. "Today · Fri, 28 Nov" */
  dayLabel?: string;
  onToggle: (id: string) => void;
  onDelete?: (id: string) => void;
  /** `time` is "HH:mm" (or undefined); the parent picks the date from the selected day. */
  onAdd?: (title: string, time?: string, remind?: boolean) => void;
  onEdit?: (id: string, changes: { title: string; time: string | null }) => void;
  onReminder?: (id: string, on: boolean) => void;
  onReorder?: (orderedIds: string[]) => void;
  onClearCompleted?: (ids: string[]) => void;
};

function formatTaskTime(iso?: string): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (isNaN(date.getTime())) return "";
  const now = new Date();
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  const timeStr = date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (date.toDateString() === now.toDateString()) return timeStr;
  if (date.toDateString() === tomorrow.toDateString()) return `Tmr ${timeStr}`;
  return `${date.toLocaleDateString([], { month: "short", day: "numeric" })} ${timeStr}`;
}

/** "2026-11-28T17:30:00" → "17:30" for <input type="time">. */
function toTimeInput(iso?: string) {
  const match = iso ? /T(\d{2}:\d{2})/.exec(iso) : null;
  return match ? match[1] : "";
}

const isOverdue = (task: DayItem) => task.status === "in_progress" && !!task.time && new Date(task.time).getTime() < Date.now();

/** Inline editor for a task's title and due time. Enter saves, Esc cancels. */
function EditTask({ item, onSave, onCancel }: { item: DayItem; onSave: (title: string, time: string | null) => void; onCancel: () => void }) {
  const [title, setTitle] = useState(item.title);
  const [time, setTime] = useState(toTimeInput(item.time));
  const titleRef = useRef<HTMLInputElement>(null);
  useEffect(() => titleRef.current?.select(), []);
  const save = () => title.trim() && onSave(title.trim(), time || null);
  const keys = (e: React.KeyboardEvent) => {
    if (e.key === "Enter") {
      e.preventDefault();
      save();
    } else if (e.key === "Escape") {
      e.preventDefault(); // handled here: don't close the sheet
      onCancel();
    }
  };
  return (
    <div className={styles.editRow}>
      <input ref={titleRef} className={styles.editTitle} value={title} aria-label="Task title" onChange={(e) => setTitle(e.target.value)} onKeyDown={keys} />
      <input className={styles.timeInput} type="time" value={time} aria-label="Due time" onChange={(e) => setTime(e.target.value)} onKeyDown={keys} />
      <div className={styles.editButtons}>
        <button type="button" className={styles.smallBtn} onClick={onCancel}>Cancel</button>
        <button type="button" className={`${styles.smallBtn} ${styles.primary}`} onClick={save} disabled={!title.trim()}>Save</button>
      </div>
    </div>
  );
}

/**
 * My day as a to-do list: a checkbox on every task, quick add at the top (Enter adds and keeps typing),
 * tap a task to edit it, completed tasks collapse at the bottom with "Clear completed".
 */
export default function DaySheet({
  grab,
  interactive,
  items,
  dayLabel,
  onToggle,
  onDelete,
  onAdd,
  onEdit,
  onReminder,
  onReorder,
  onClearCompleted,
}: Props) {
  const [newTitle, setNewTitle] = useState("");
  const [newTime, setNewTime] = useState("");
  const [newRemind, setNewRemind] = useState(false);
  const [showTime, setShowTime] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showCompleted, setShowCompleted] = useState(true);
  const [announcement, setAnnouncement] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const addRef = useRef<HTMLInputElement>(null);
  const focusHandleOf = useRef<string | null>(null);

  const inProgress = items.filter((i) => i.status === "in_progress").sort(compareTasks);
  const completed = items.filter((i) => i.status === "done").sort(compareTasks);
  const total = inProgress.length + completed.length;

  // While open: move focus into the sheet, keep Tab inside it, and give focus back on close.
  useEffect(() => {
    if (!interactive) return;
    const sheet = sheetRef.current;
    const opener = document.activeElement as HTMLElement | null;
    sheet?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Tab" || !sheet) return;
      const nodes = [...sheet.querySelectorAll<HTMLElement>("button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex='-1'])")];
      if (!nodes.length) return;
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === sheet)) {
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
      if (sheet?.contains(document.activeElement) || document.activeElement === document.body) opener?.focus({ preventScroll: true });
    };
  }, [interactive]);

  // After a keyboard move, keep focus on the moved task's handle.
  useEffect(() => {
    const id = focusHandleOf.current;
    if (!id) return;
    focusHandleOf.current = null;
    listRef.current?.querySelector<HTMLButtonElement>(`[data-handle="${id}"]`)?.focus();
  });

  const handleAddSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newTitle.trim();
    if (!trimmed) return;
    onAdd?.(trimmed, newTime || undefined, !!newTime && newRemind);
    setAnnouncement(`Added ${trimmed}.`);
    setNewTitle("");
    setNewTime("");
    setNewRemind(false);
    setShowTime(false);
    addRef.current?.focus(); // ready for the next one
  };

  const move = (ids: string[], from: number, to: number) => {
    const next = [...ids];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    return next;
  };

  /* ---- keyboard reorder: arrow keys on the grip handle ---- */
  const onHandleKey = (e: React.KeyboardEvent, index: number) => {
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
    e.preventDefault();
    const to = index + (e.key === "ArrowUp" ? -1 : 1);
    if (to < 0 || to >= inProgress.length) return;
    const ids = move(inProgress.map((t) => t.id), index, to);
    focusHandleOf.current = inProgress[index].id;
    onReorder?.(ids);
    setAnnouncement(`${inProgress[index].title} moved to position ${to + 1} of ${inProgress.length}.`);
  };

  /* ---- pointer reorder: the row follows the finger, the others slide out of the way (transforms only) ---- */
  const drag = useRef<{ id: string; from: number; to: number; startY: number; rows: HTMLElement[]; tops: number[]; heights: number[] } | null>(null);
  const onHandleDown = (e: ReactPointerEvent<HTMLButtonElement>, index: number) => {
    if (e.button !== 0) return;
    const rows = [...(listRef.current?.querySelectorAll<HTMLElement>("[data-row-progress]") ?? [])];
    if (!rows[index]) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const rects = rows.map((r) => r.getBoundingClientRect());
    drag.current = {
      id: inProgress[index].id,
      from: index,
      to: index,
      startY: e.clientY,
      rows,
      tops: rects.map((r) => r.top),
      heights: rects.map((r, i) => (rects[i + 1] ? rects[i + 1].top - r.top : r.height)),
    };
    rows[index].dataset.dragging = "true";
  };
  const onHandleMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const d = drag.current;
    if (!d) return;
    const dy = e.clientY - d.startY;
    const center = d.tops[d.from] + d.heights[d.from] / 2 + dy;
    let to = 0;
    d.tops.forEach((top, i) => {
      if (i !== d.from && center > top + d.heights[i] / 2) to = i >= d.from ? i : i + 1;
    });
    to = Math.max(0, Math.min(d.rows.length - 1, to));
    d.to = to;
    d.rows.forEach((row, i) => {
      if (i === d.from) row.style.transform = `translateY(${dy}px)`;
      else if (d.from < to && i > d.from && i <= to) row.style.transform = `translateY(${-d.heights[d.from]}px)`;
      else if (to < d.from && i >= to && i < d.from) row.style.transform = `translateY(${d.heights[d.from]}px)`;
      else row.style.transform = "";
    });
  };
  const onHandleUp = () => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    d.rows.forEach((row) => {
      row.style.transform = "";
      delete row.dataset.dragging;
    });
    if (d.to !== d.from) {
      onReorder?.(move(inProgress.map((t) => t.id), d.from, d.to));
      setAnnouncement(`${inProgress[d.from].title} moved to position ${d.to + 1} of ${inProgress.length}.`);
    }
  };

  const renderRow = (r: DayItem, index: number, done: boolean) => {
    if (editingId === r.id) {
      return (
        <li key={r.id} className={styles.row} data-row-progress={done ? undefined : ""}>
          <EditTask
            item={r}
            onCancel={() => setEditingId(null)}
            onSave={(title, time) => {
              setEditingId(null);
              onEdit?.(r.id, { title, time });
            }}
          />
        </li>
      );
    }
    const time = formatTaskTime(r.time);
    return (
      <li key={r.id} className={`${styles.row} ${done ? styles.done : ""}`} data-row-progress={done ? undefined : ""}>
        <button
          type="button"
          role="checkbox"
          aria-checked={done}
          aria-label={r.title}
          className={styles.check}
          onClick={() => {
            onToggle(r.id);
            setAnnouncement(done ? `${r.title} marked not done.` : `${r.title} done.`);
          }}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M6.5 12.5l3.5 3.5 7.5-8" />
          </svg>
        </button>
        <div className={styles.textWrap}>
          {/* tap the task to edit it */}
          <button type="button" className={styles.title} onClick={() => onEdit && setEditingId(r.id)} tabIndex={-1}>
            {r.title}
          </button>
          {(time || r.note) && (
            <div className={styles.meta}>
              {time && (
                <span className={`${styles.timeChip} ${isOverdue(r) ? styles.overdue : ""}`}>
                  <ClockIcon width={12} height={12} />
                  {time}
                  {isOverdue(r) && <span className={styles.srOnly}> (overdue)</span>}
                </span>
              )}
              {r.remind && !done && (
                <span className={styles.remindChip} title="Reminder on">
                  <BellIcon width={12} height={12} />
                </span>
              )}
              {r.note && <span className={styles.sub}>{r.note}</span>}
            </div>
          )}
        </div>
        <div className={styles.actions}>
          {!done && r.time && onReminder && (
            <button
              type="button"
              className={`${styles.actionBtn} ${r.remind ? styles.on : ""}`}
              aria-label={r.remind ? `Turn off reminder for ${r.title}` : `Remind me about ${r.title}`}
              aria-pressed={!!r.remind}
              title={r.remind ? "Reminder on" : "Remind me"}
              onClick={() => onReminder(r.id, !r.remind)}
            >
              {r.remind ? <BellIcon width={15} height={15} /> : <BellOffIcon width={15} height={15} />}
            </button>
          )}
          {onEdit && (
            <button type="button" className={styles.actionBtn} aria-label={`Edit ${r.title}`} title="Edit" onClick={() => setEditingId(r.id)}>
              <PencilIcon width={15} height={15} />
            </button>
          )}
          {onDelete && (
            <button type="button" className={`${styles.actionBtn} ${styles.danger}`} aria-label={`Delete ${r.title}`} title="Delete" onClick={() => onDelete(r.id)}>
              <TrashIcon width={15} height={15} />
            </button>
          )}
          {!done && onReorder && inProgress.length > 1 && (
            <button
              type="button"
              className={styles.handle}
              data-handle={r.id}
              aria-label={`Reorder ${r.title}. Use the up and down arrow keys.`}
              title="Drag to reorder"
              onKeyDown={(e) => onHandleKey(e, index)}
              onPointerDown={(e) => onHandleDown(e, index)}
              onPointerMove={onHandleMove}
              onPointerUp={onHandleUp}
              onPointerCancel={onHandleUp}
            >
              <GripIcon width={15} height={15} />
            </button>
          )}
        </div>
      </li>
    );
  };

  return (
    <div
      ref={sheetRef}
      tabIndex={-1}
      className={`${styles.sheet} ${interactive ? "" : styles.inert}`}
      role="dialog"
      aria-modal={interactive || undefined}
      aria-label="My day"
      // While closed the sheet is only moved off-screen; `inert` also removes it from Tab order and screen readers.
      inert={!interactive}
      aria-hidden={!interactive}
    >
      {/* the top part is the drag handle: pull down to dismiss */}
      <div className={styles.grab} {...grab}>
        <div className={styles.bar} />
        <div className={styles.titleRow}>
          <h2>My day</h2>
          {dayLabel && <span className={styles.date}>{dayLabel}</span>}
        </div>
        <div className={styles.progress}>
          <span>{total === 0 ? "No tasks yet" : `${completed.length} of ${total} done`}</span>
          <span className={styles.summaryCounts} aria-hidden="true">
            {inProgress.length} in progress · {completed.length} done
          </span>
        </div>
        <div className={styles.progressTrack} aria-hidden="true">
          <div className={styles.progressFill} style={{ transform: `scaleX(${total ? completed.length / total : 0})` }} />
        </div>
      </div>

      {/* quick add: Enter adds and keeps the cursor here for the next task */}
      <form className={styles.addForm} onSubmit={handleAddSubmit}>
        <PlusIcon className={styles.addIcon} width={18} height={18} aria-hidden="true" />
        <input
          ref={addRef}
          type="text"
          className={styles.addInput}
          placeholder="Add a task"
          aria-label="New task"
          value={newTitle}
          onChange={(e) => setNewTitle(e.target.value)}
        />
        {showTime || newTime ? (
          <input
            type="time"
            className={styles.timeInput}
            aria-label="Due time (optional)"
            value={newTime}
            onChange={(e) => setNewTime(e.target.value)}
          />
        ) : (
          <button type="button" className={styles.actionBtn} aria-label="Add a due time" title="Due time" onClick={() => setShowTime(true)}>
            <ClockIcon width={16} height={16} />
          </button>
        )}
        {newTime && (
          <button
            type="button"
            className={`${styles.actionBtn} ${newRemind ? styles.on : ""}`}
            aria-label={newRemind ? "Don't remind me" : "Remind me at this time"}
            aria-pressed={newRemind}
            onClick={() => setNewRemind((on) => !on)}
          >
            {newRemind ? <BellIcon width={15} height={15} /> : <BellOffIcon width={15} height={15} />}
          </button>
        )}
        <button type="submit" className={styles.addBtn} disabled={!newTitle.trim()}>
          Add
        </button>
      </form>

      <div className={styles.list} ref={listRef}>
        {total === 0 && <p className={styles.empty}>Nothing here yet. Add your first task above.</p>}

        {inProgress.length > 0 && (
          <ul className={styles.items} aria-label="To do">
            {inProgress.map((r, i) => renderRow(r, i, false))}
          </ul>
        )}
        {total > 0 && inProgress.length === 0 && <p className={styles.allDone}>All done for this day 🎉</p>}

        {completed.length > 0 && (
          <section className={styles.completed} aria-label="Completed">
            <div className={styles.completedHead}>
              <button type="button" className={styles.completedToggle} aria-expanded={showCompleted} onClick={() => setShowCompleted((v) => !v)}>
                <ChevronIcon className={styles.chevron} width={14} height={14} aria-hidden="true" />
                Completed ({completed.length})
              </button>
              {onClearCompleted && (
                <button type="button" className={styles.clearBtn} onClick={() => onClearCompleted(completed.map((t) => t.id))}>
                  Clear completed
                </button>
              )}
            </div>
            {showCompleted && <ul className={styles.items}>{completed.map((r, i) => renderRow(r, i, true))}</ul>}
          </section>
        )}
        <p className={styles.srOnly} aria-live="polite">{announcement}</p>
      </div>
    </div>
  );
}
