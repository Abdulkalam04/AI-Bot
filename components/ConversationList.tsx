"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import list from "./ConversationList.module.css";
import { TrashIcon, PencilIcon, DownloadIcon, MoreIcon } from "./Icons";
import { renameConversation, searchConversations, useConversations, type Conversation } from "@/lib/history";
import { downloadConversation, type ExportFormat } from "@/lib/exportConversation";
import { STRINGS } from "@/lib/strings";

function formatRelativeDate(timestamp: number): string {
  const now = Date.now();
  const diff = Math.max(0, now - timestamp);
  const s = Math.floor(diff / 1000);
  if (s < 60) return "Just now";
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d === 1) return "Yesterday";
  if (d < 7) return `${d}d ago`;
  const w = Math.floor(d / 7);
  if (w < 4) return `${w}w ago`;
  return new Date(timestamp).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** Inline rename field: Enter or leaving the field saves, Esc cancels. */
function RenameField({ conversation, onDone }: { conversation: Conversation; onDone: () => void }) {
  const [value, setValue] = useState(conversation.title);
  const finished = useRef(false);
  const finish = (save: boolean) => {
    if (finished.current) return;
    finished.current = true;
    if (save && value.trim() !== conversation.title) renameConversation(conversation.id, value);
    onDone();
  };
  return (
    <input
      className={list.renameInput}
      value={value}
      maxLength={80}
      aria-label={`Rename "${conversation.title}"`}
      // focus right away: the user just pressed Rename
      autoFocus
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => finish(true)}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          finish(true);
        } else if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation(); // don't close the sheet
          finish(false);
        }
      }}
    />
  );
}

/** The ⋯ menu of a chat: Rename, Export (Markdown / text), Delete. Arrow keys move, Esc closes. */
function RowMenu({
  conversation,
  onRename,
  onDelete,
  onClose,
}: {
  conversation: Conversation;
  onRename: () => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    menuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
    const onPointer = (e: PointerEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) onClose();
    };
    document.addEventListener("pointerdown", onPointer);
    return () => document.removeEventListener("pointerdown", onPointer);
  }, [onClose]);
  const pick = (action: () => void) => {
    onClose();
    action();
  };
  const exportAs = (format: ExportFormat) => downloadConversation(conversation, format);
  return (
    <div
      ref={menuRef}
      className={list.menu}
      role="menu"
      aria-label={`Options for "${conversation.title}"`}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault(); // handled here: don't close the drawer
          onClose();
        } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          const items = [...(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [])];
          const i = items.indexOf(document.activeElement as HTMLButtonElement);
          items[(i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
        }
      }}
    >
      <button role="menuitem" onClick={() => pick(onRename)}><PencilIcon width={15} height={15} />Rename</button>
      <button role="menuitem" onClick={() => pick(() => exportAs("md"))}><DownloadIcon width={15} height={15} />Export as Markdown (.md)</button>
      <button role="menuitem" onClick={() => pick(() => exportAs("txt"))}><DownloadIcon width={15} height={15} />Export as plain text (.txt)</button>
      <button role="menuitem" className={list.dangerItem} onClick={() => pick(onDelete)}><TrashIcon width={15} height={15} />Delete</button>
    </div>
  );
}

/**
 * Saved chats with search, rename, export and delete. Used by the sidebar (docked on wide screens,
 * a slide-in drawer on phones and tablets).
 */
export default function ConversationList({
  activeId,
  onSelectConversation,
  onDeleteConversation,
}: {
  activeId?: string | null;
  onSelectConversation: (id: string) => void;
  /** Parent deletes the conversation (and offers Undo). */
  onDeleteConversation: (id: string) => void;
}) {
  const conversations = useConversations();
  const [query, setQuery] = useState("");
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [menuId, setMenuId] = useState<string | null>(null);
  const closeMenu = useCallback(() => setMenuId(null), []);
  const results = searchConversations(conversations, query);

  return (
    <>
      {conversations.length > 0 && (
        <div className={list.searchRow}>
          <input
            type="search"
            className={list.search}
            placeholder="Search chats"
            aria-label="Search chats"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              // Esc clears the search first; a second Esc closes the drawer.
              if (e.key === "Escape" && query) {
                e.preventDefault();
                setQuery("");
              }
            }}
          />
        </div>
      )}

      <div className={list.content}>
        {conversations.length === 0 ? (
          <div className={list.empty}>No conversations yet.</div>
        ) : results.length === 0 ? (
          <div className={list.empty} role="status">No chats match “{query.trim()}”.</div>
        ) : (
          <>
            <p className={list.heading}>{query ? "Results" : "Recents"}</p>
            <ul className={list.list} aria-label={query ? `${results.length} matching chats` : "Chats"}>
              {results.map(({ conversation: c, snippet }) => (
                <li key={c.id} className={`${list.item} ${c.id === activeId ? list.activeItem : ""}`}>
                  {renamingId === c.id ? (
                    <RenameField conversation={c} onDone={() => setRenamingId(null)} />
                  ) : (
                    <button
                      type="button"
                      className={list.itemContent}
                      aria-current={c.id === activeId ? "true" : undefined}
                      onClick={() => onSelectConversation(c.id)}
                    >
                      <span className={list.itemTitle}>{c.title || STRINGS.newChat}</span>
                      {snippet && <span className={list.itemSnippet}>{snippet}</span>}
                      <span className={list.itemDate}>{formatRelativeDate(c.updatedAt || c.createdAt)}</span>
                    </button>
                  )}
                  <div className={list.itemActions}>
                    <button
                      type="button"
                      className={list.action}
                      aria-label={`More options for "${c.title || STRINGS.newChat}"`}
                      title="More options"
                      aria-haspopup="menu"
                      aria-expanded={menuId === c.id}
                      onClick={() => setMenuId((id) => (id === c.id ? null : c.id))}
                    >
                      <MoreIcon width={17} height={17} />
                    </button>
                    {menuId === c.id && (
                      <RowMenu
                        conversation={c}
                        onClose={closeMenu}
                        onRename={() => setRenamingId(c.id)}
                        onDelete={() => onDeleteConversation(c.id)}
                      />
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </>
  );
}
