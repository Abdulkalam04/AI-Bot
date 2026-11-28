import type { DayItem } from "./tasks";

/** Reminders that are this late (app was closed) still fire once; older ones are skipped silently. */
export const LATE_GRACE_MS = 60 * 60 * 1000;
/** Re-check at least this often, so long timers can't drift or exceed setTimeout's limit. */
export const MAX_WAIT_MS = 60 * 60 * 1000;

/**
 * Pure scheduling logic (unit-tested in scripts/test-reminders.mjs).
 * Returns the reminders to fire now, ones that are too old to bother with, and how long to wait for the next.
 */
export function planReminders(tasks: readonly DayItem[], now: number) {
  const due: DayItem[] = [];
  const stale: DayItem[] = [];
  let next = Infinity;
  for (const task of tasks) {
    if (!task.remind || !task.time || task.remindedAt || task.status === "done") continue;
    const at = new Date(task.time).getTime();
    if (isNaN(at)) continue;
    if (at <= now) (now - at <= LATE_GRACE_MS ? due : stale).push(task);
    else next = Math.min(next, at);
  }
  const waitMs = next === Infinity ? null : Math.min(MAX_WAIT_MS, Math.max(0, next - now));
  return { due, stale, waitMs };
}

export function reminderText(task: DayItem, now: number) {
  const at = new Date(task.time!).getTime();
  const late = now - at > 2 * 60 * 1000;
  const time = new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return { title: task.title, body: late ? `Was due at ${time}` : `Due now (${time})` };
}
