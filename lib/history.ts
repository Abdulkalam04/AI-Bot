import { useSyncExternalStore } from "react";
import type { Msg } from "./types";
import { createLocalStore } from "./localStore";

export type Conversation = {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  messages: Msg[];
  /** The user renamed it: autosave keeps this title instead of using the first message. */
  titleEdited?: boolean;
};

const EMPTY: Conversation[] = [];

const byUpdated = (a: Conversation, b: Conversation) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0);

const store = createLocalStore<Conversation[]>(
  "puddle-history",
  (raw) =>
    Array.isArray(raw)
      ? raw
          .filter((item): item is Conversation => Boolean(item && typeof item === "object" && typeof item.id === "string"))
          .sort(byUpdated)
      : EMPTY,
  EMPTY
);

export function listConversations(): Conversation[] {
  return store.read();
}

/** React hook: saved conversations, newest first. */
export function useConversations(): Conversation[] {
  return useSyncExternalStore(store.subscribe, store.read, store.serverSnapshot);
}

export function getConversation(id: string): Conversation | null {
  return store.read().find((item) => item.id === id) ?? null;
}

export function saveConversation(c: Conversation): void {
  const list = store.read();
  const next = list.some((item) => item.id === c.id)
    ? list.map((item) => (item.id === c.id ? c : item))
    : [c, ...list];
  store.write([...next].sort(byUpdated));
}

/** Removes a conversation and returns it, so the caller can offer "Undo". */
export function deleteConversation(id: string): Conversation | null {
  const list = store.read();
  const removed = list.find((item) => item.id === id) ?? null;
  if (removed) store.write(list.filter((item) => item.id !== id));
  return removed;
}

/** Renames a conversation. An empty name goes back to the automatic title. */
export function renameConversation(id: string, title: string): void {
  const existing = getConversation(id);
  if (!existing) return;
  const clean = title.replace(/\s+/g, " ").trim().slice(0, 80);
  const firstUser = existing.messages.find((m) => m.role === "user")?.text;
  saveConversation({
    ...existing,
    title: clean || (firstUser ? firstUser.slice(0, 40) : "New chat"),
    titleEdited: !!clean,
  });
}

/**
 * Conversations whose title or messages contain `query` (case-insensitive), with a short snippet of the
 * first matching message when the title itself doesn't match.
 */
export function searchConversations(list: Conversation[], query: string): Array<{ conversation: Conversation; snippet?: string }> {
  const q = query.trim().toLowerCase();
  if (!q) return list.map((conversation) => ({ conversation }));
  const results: Array<{ conversation: Conversation; snippet?: string }> = [];
  for (const conversation of list) {
    if (conversation.title.toLowerCase().includes(q)) {
      results.push({ conversation });
      continue;
    }
    const hit = conversation.messages.find((m) => m.text?.toLowerCase().includes(q));
    if (hit?.text) {
      const at = hit.text.toLowerCase().indexOf(q);
      const start = Math.max(0, at - 30);
      const end = Math.min(hit.text.length, at + q.length + 50);
      results.push({
        conversation,
        snippet: `${start > 0 ? "…" : ""}${hit.text.slice(start, end).replace(/\s+/g, " ")}${end < hit.text.length ? "…" : ""}`,
      });
    }
  }
  return results;
}

export function clearAll(): void {
  store.write(null);
}

/** Drops UI-only fields and typing bubbles before a conversation is stored. */
export function stripTransient(messages: Msg[]): Msg[] {
  return messages
    .filter((m) => m.role !== "typing" && m.role !== "error")
    .map((m) => {
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { leaving, fromComposer, attachments, ...rest } = m;
      // keep only the names of attached files; their contents aren't stored
      const meta = attachments?.length ? attachments.map((a) => ({ name: a.name, kind: a.kind })) : rest.attachmentMeta;
      return { ...rest, ...(meta?.length ? { attachmentMeta: meta } : {}) };
    });
}

/** Saves `messages` under `id`, keeping the original creation time. Does nothing for an empty chat. */
export function persistConversation(id: string, messages: Msg[]): void {
  const clean = stripTransient(messages);
  if (clean.length === 0) return;
  const existing = getConversation(id);
  const firstUser = clean.find((m) => m.role === "user");
  const now = Date.now();
  saveConversation({
    id,
    title: existing?.titleEdited ? existing.title : firstUser?.text ? firstUser.text.slice(0, 40) : (existing?.title ?? "New chat"),
    titleEdited: existing?.titleEdited,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    messages: clean,
  });
}
