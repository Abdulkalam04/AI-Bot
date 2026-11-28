"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { useSession } from "next-auth/react";
import styles from "./Sidebar.module.css";
import ConversationList from "./ConversationList";
import { ComposeIcon, HistoryIcon, SidebarIcon, SlidersIcon, XIcon } from "./Icons";
import { useSheetDialog } from "./useSheetDialog";
import { APP_NAME } from "@/lib/config";

type Props = {
  /**
   * "docked": always-visible column (laptops/desktops). "rail": the collapsed form, a narrow strip of icons.
   * "drawer": slides in over the page (phones/tablets).
   */
  mode: "docked" | "rail" | "drawer";
  activeId?: string | null;
  onSelectConversation: (id: string) => void;
  onDeleteConversation: (id: string) => void;
  onNewChat: () => void;
  /** Opens Settings; gets the button so focus can return to it. */
  onOpenSettings: (opener: HTMLButtonElement) => void;
  /** Docked: collapse the sidebar. Drawer: close it. */
  onClose: () => void;
  returnFocusRef: RefObject<HTMLButtonElement | null>;
  inert?: boolean;
  /** Rail: expand back to the full sidebar. */
  onExpand?: () => void;
};

const CLOSE_MS = 220;

export default function Sidebar(props: Props) {
  if (props.mode === "rail") return <Rail {...props} />;
  return props.mode === "docked" ? <Docked {...props} /> : <Drawer {...props} />;
}

/** Collapsed sidebar: icons only (expand, new chat, chats, account), with tooltips. */
function Rail({ onExpand, onNewChat, onOpenSettings, inert }: Props) {
  const { data: session } = useSession();
  const name = session?.user?.name || session?.user?.email || "Signed in";
  return (
    <nav className={styles.rail} aria-label="Sidebar" inert={inert}>
      <button type="button" className={styles.railBtn} aria-label="Expand sidebar" title="Expand sidebar" onClick={onExpand}>
        <SidebarIcon />
      </button>
      <button type="button" className={`${styles.railBtn} ${styles.railNew}`} aria-label="Start a new chat" title="New chat" onClick={onNewChat}>
        <ComposeIcon width={18} height={18} />
      </button>
      <button type="button" className={styles.railBtn} aria-label="Show chats" title="Chats" onClick={onExpand}>
        <HistoryIcon />
      </button>
      <span className={styles.railSpacer} />
      <button
        type="button"
        className={styles.railAvatar}
        aria-label="Settings and account"
        title="Settings"
        onClick={(e) => onOpenSettings(e.currentTarget)}
      >
        {name.trim().charAt(0).toUpperCase()}
      </button>
    </nav>
  );
}

/** The shared contents: brand, New chat, chats, and the account / settings button. */
function Contents({ mode, activeId, onSelectConversation, onDeleteConversation, onNewChat, onOpenSettings, onClose, closeRef }: Props & { closeRef?: RefObject<HTMLButtonElement | null> }) {
  const { data: session } = useSession();
  const name = session?.user?.name || session?.user?.email || "Signed in";
  return (
    <>
      <div className={styles.top}>
        {/* eslint-disable-next-line @next/next/no-img-element -- a tiny static SVG; next/image adds nothing */}
        <img src="/logo.svg" alt="" width={26} height={26} className={styles.logo} />
        <span className={styles.brand}>{APP_NAME}</span>
        <button
          ref={closeRef}
          type="button"
          className={styles.iconBtn}
          aria-label={mode === "docked" ? "Collapse sidebar" : "Close chat history"}
          title={mode === "docked" ? "Collapse sidebar" : undefined}
          onClick={onClose}
        >
          {mode === "docked" ? <SidebarIcon /> : <XIcon />}
        </button>
      </div>

      <button type="button" className={styles.newChat} aria-label="Start a new chat" onClick={onNewChat}>
        <ComposeIcon width={17} height={17} />
        <span>New chat</span>
      </button>

      <ConversationList activeId={activeId} onSelectConversation={onSelectConversation} onDeleteConversation={onDeleteConversation} />

      <div className={styles.footer}>
        <button
          type="button"
          className={styles.account}
          aria-label="Settings and account"
          onClick={(e) => onOpenSettings(e.currentTarget)}
        >
          <span className={styles.avatar} aria-hidden="true">{name.trim().charAt(0).toUpperCase()}</span>
          <span className={styles.accountText}>
            <span className={styles.accountName}>{name}</span>
            <span className={styles.accountHint}>Settings</span>
          </span>
          <SlidersIcon width={17} height={17} />
        </button>
      </div>
    </>
  );
}

function Docked(props: Props) {
  return (
    <nav className={`${styles.sidebar} ${styles.docked}`} aria-label="Chat history" inert={props.inert}>
      <Contents {...props} />
    </nav>
  );
}

function Drawer(props: Props) {
  const panelRef = useRef<HTMLDivElement>(null);
  const backdropRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const [closing, setClosing] = useState(false);
  const closingRef = useRef(false);
  const timer = useRef<number | null>(null);

  const requestClose = () => {
    if (closingRef.current) return;
    closingRef.current = true;
    setClosing(true);
    timer.current = window.setTimeout(() => props.onClose(), CLOSE_MS);
  };
  useEffect(() => () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
  }, []);

  useSheetDialog({ panelRef, initialFocusRef: closeRef, returnFocusRef: props.returnFocusRef, onClose: requestClose });

  // Swipe left to close: the drawer follows the finger (transform only), closes past a third or on a flick.
  const swipe = useRef<{ id: number; x: number; y: number; dx: number; t: number; v: number; active: boolean } | null>(null);
  const onPointerDown = (e: React.PointerEvent) => {
    if (e.pointerType === "mouse" || (e.target as HTMLElement).closest("input, textarea")) return;
    swipe.current = { id: e.pointerId, x: e.clientX, y: e.clientY, dx: 0, t: e.timeStamp, v: 0, active: false };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const s = swipe.current;
    const panel = panelRef.current;
    if (!s || s.id !== e.pointerId || !panel) return;
    const dx = e.clientX - s.x;
    if (!s.active) {
      // only a clearly horizontal swipe to the left takes over (vertical scrolling of the list keeps working)
      if (Math.abs(dx) < 10 || Math.abs(dx) < Math.abs(e.clientY - s.y)) return;
      if (dx > 0) {
        swipe.current = null;
        return;
      }
      s.active = true;
      try {
        panel.setPointerCapture(e.pointerId);
      } catch {
        // pointer already gone
      }
    }
    const dt = Math.max(1, e.timeStamp - s.t);
    s.v = s.v * 0.6 + ((dx - s.dx) / dt) * 0.4;
    s.dx = Math.min(0, dx);
    s.t = e.timeStamp;
    panel.style.transition = "none";
    panel.style.transform = `translateX(${s.dx}px)`;
    if (backdropRef.current) backdropRef.current.style.opacity = String(1 + s.dx / panel.offsetWidth);
  };
  const onPointerUp = () => {
    const s = swipe.current;
    const panel = panelRef.current;
    swipe.current = null;
    if (!s?.active || !panel) return;
    const shut = s.dx < -panel.offsetWidth / 3 || s.v < -0.5;
    panel.style.transition = "transform 0.22s cubic-bezier(0.2, 0.8, 0.2, 1)";
    panel.style.transform = shut ? "translateX(-105%)" : "";
    if (backdropRef.current) {
      backdropRef.current.style.transition = "opacity 0.22s";
      backdropRef.current.style.opacity = shut ? "0" : "";
    }
    if (shut) {
      closingRef.current = true;
      timer.current = window.setTimeout(() => props.onClose(), 220);
    }
  };

  return (
    <div className={styles.layer} data-closing={closing || undefined}>
      <button ref={backdropRef} className={styles.backdrop} aria-label="Close chat history" tabIndex={-1} onClick={requestClose} />
      <div
        ref={panelRef}
        className={`${styles.sidebar} ${styles.drawer}`}
        role="dialog"
        aria-modal="true"
        aria-label="Chat history"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <Contents {...props} onClose={requestClose} closeRef={closeRef} />
      </div>
    </div>
  );
}
