import { useSyncExternalStore } from "react";
import { createLocalStore } from "./localStore";

export type DayItem = {
  id: string;
  title: string;
  note?: string;
  time?: string; // ISO datetime string
  status: "in_progress" | "done";
  createdAt: number;
  /** Notify at `time` (Notification API while Puddle is open, plus an in-app toast). */
  remind?: boolean;
  /** When the reminder fired; cleared when the time changes. */
  remindedAt?: number;
  /** Manual position from drag-to-reorder; tasks without one sort by time. */
  order?: number;
};

const EMPTY: DayItem[] = [];

const store = createLocalStore<DayItem[]>(
  "puddle-tasks",
  (raw) =>
    Array.isArray(raw)
      ? raw.filter(
          (item): item is DayItem =>
            Boolean(item && typeof item === "object" && typeof item.id === "string" && typeof item.title === "string")
        )
      : EMPTY,
  EMPTY
);

export function listTasks(): DayItem[] {
  return store.read();
}

/** React hook: the current task list, re-rendering on every change. */
export function useTasks(): DayItem[] {
  return useSyncExternalStore(store.subscribe, store.read, store.serverSnapshot);
}

export function createTask(data: { title: string; note?: string; time?: string; remind?: boolean }): DayItem {
  const existing = store.read();
  const orders = existing.map((t) => t.order).filter((o): o is number => typeof o === "number");
  const newItem: DayItem = {
    id: "t_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    title: data.title.trim(),
    ...(data.note?.trim() ? { note: data.note.trim() } : {}),
    ...(data.time?.trim() ? { time: data.time.trim() } : {}),
    status: "in_progress",
    createdAt: Date.now(),
    ...(data.remind && data.time?.trim() ? { remind: true } : {}),
    // Once the user has reordered, new tasks go to the top of the manual order.
    ...(orders.length ? { order: Math.min(...orders) - 1 } : {}),
  };
  store.write([newItem, ...existing]);
  return newItem;
}

export function updateTask(id: string, updates: Partial<Omit<DayItem, "id" | "createdAt">>): DayItem | null {
  const list = store.read();
  const index = list.findIndex((item) => item.id === id);
  if (index === -1) return null;
  const updated: DayItem = { ...list[index], ...updates };
  const next = [...list];
  next[index] = updated;
  store.write(next);
  return updated;
}

/** Edit title and/or time. Changing the time re-arms the reminder. */
export function editTask(id: string, changes: { title?: string; time?: string | null }): DayItem | null {
  const current = store.read().find((item) => item.id === id);
  if (!current) return null;
  const next: DayItem = { ...current };
  if (changes.title !== undefined && changes.title.trim()) next.title = changes.title.trim();
  if (changes.time !== undefined) {
    if (changes.time) next.time = changes.time;
    else {
      delete next.time;
      delete next.remind;
    }
    if (changes.time !== current.time) delete next.remindedAt;
  }
  // Replace (not merge), so cleared fields really go away.
  store.write(store.read().map((t) => (t.id === id ? next : t)));
  return next;
}

export function setReminder(id: string, remind: boolean): DayItem | null {
  return updateTask(id, { remind, remindedAt: undefined });
}

/** Saves a manual order for the given tasks (others keep theirs). */
export function reorderTasks(orderedIds: string[]): void {
  const position = new Map(orderedIds.map((id, i) => [id, i]));
  store.write(store.read().map((t) => (position.has(t.id) ? { ...t, order: position.get(t.id) } : t)));
}

/** Sort: manual order when both have one, otherwise by due time, then creation. */
export function compareTasks(a: DayItem, b: DayItem): number {
  if (typeof a.order === "number" && typeof b.order === "number") return a.order - b.order;
  if (a.time && b.time) {
    const ta = new Date(a.time).getTime();
    const tb = new Date(b.time).getTime();
    if (!isNaN(ta) && !isNaN(tb) && ta !== tb) return ta - tb;
  }
  if (a.time && !b.time) return -1;
  if (!a.time && b.time) return 1;
  return a.createdAt - b.createdAt;
}

export function toggleTask(id: string): DayItem | null {
  const current = store.read().find((item) => item.id === id);
  if (!current) return null;
  return updateTask(id, { status: current.status === "in_progress" ? "done" : "in_progress" });
}

/** Removes a task and returns it, so the caller can offer "Undo". */
export function deleteTask(id: string): DayItem | null {
  const list = store.read();
  const removed = list.find((item) => item.id === id) ?? null;
  if (removed) store.write(list.filter((item) => item.id !== id));
  return removed;
}

export function restoreTask(item: DayItem): void {
  const list = store.read();
  if (list.some((existing) => existing.id === item.id)) return;
  store.write([item, ...list]);
}

/** Removes the given completed tasks and returns them, so the caller can offer "Undo". */
export function clearCompletedTasks(ids: string[]): DayItem[] {
  const remove = new Set(ids);
  const list = store.read();
  const removed = list.filter((t) => remove.has(t.id) && t.status === "done");
  if (removed.length) store.write(list.filter((t) => !removed.includes(t)));
  return removed;
}

/** Puts tasks back (Undo), skipping any that already exist. */
export function restoreTasks(items: DayItem[]): void {
  const list = store.read();
  const missing = items.filter((item) => !list.some((t) => t.id === item.id));
  if (missing.length) store.write([...missing, ...list]);
}

export function clearAllTasks(): void {
  store.write(null);
}
