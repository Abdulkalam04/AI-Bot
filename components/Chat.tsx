"use client";
import { useEffect, useRef, useState } from "react";
import type { ComponentPropsWithoutRef } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { Components } from "react-markdown";
import { CheckIcon, CopyIcon, FileIcon, PencilIcon, RefreshIcon, StopIcon } from "./Icons";
import styles from "./Chat.module.css";
import { APP_NAME } from "@/lib/config";
import type { Msg } from "@/lib/types";

export type { Msg } from "@/lib/types";

// ---- word-by-word fade for plain (non-markdown) text ----
function Words({ text }: { text: string }) {
  const words = text.split(" ");
  // "Storing information from previous renders": remember where the newest batch of words starts,
  // so only those fade in (with a stagger) and earlier words stay put.
  const [batch, setBatch] = useState({ count: 0, start: 0 });
  if (words.length !== batch.count) {
    setBatch({ count: words.length, start: Math.min(batch.count, words.length) });
  }
  return (
    <>
      {words.map((w, i) => {
        const fresh = i >= batch.start;
        return (
          <span key={i}>
            {i > 0 && " "}
            <span
              className={fresh ? styles.w : undefined}
              // Soft stagger, capped so a big chunk never takes more than ~0.6 s to appear.
              style={fresh ? { animationDelay: `${Math.min(i - batch.start, 8) * 70}ms` } : undefined}
            >{w}</span>
          </span>
        );
      })}
    </>
  );
}

// ---- inline code-copy button ----
function CodeBlock({ children, className }: ComponentPropsWithoutRef<"code">) {
  const [copied, setCopied] = useState(false);
  const isBlock = className?.startsWith("language-");
  const codeText = typeof children === "string" ? children : String(children ?? "");

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(codeText.trimEnd());
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch { /* ignore */ }
  };

  if (!isBlock) {
    return <code className={styles.inlineCode}>{children}</code>;
  }

  const lang = className ? className.replace("language-", "") : "";
  return (
    <div className={styles.codeBlock}>
      <div className={styles.codeHeader}>
        {lang && <span className={styles.codeLang}>{lang}</span>}
        <button className={styles.codeCopy} onClick={handleCopy} aria-label="Copy code">
          {copied ? <CheckIcon width={12} height={12} /> : <CopyIcon width={12} height={12} />}
          <span>{copied ? "Copied" : "Copy"}</span>
        </button>
      </div>
      <pre className={styles.codePre}><code>{children}</code></pre>
    </div>
  );
}

// ---- react-markdown component overrides ----
const mdComponents: Components = {
  // Safe external links
  a: ({ href, children }) => (
    <a href={href} target="_blank" rel="noopener noreferrer" className={styles.mdLink}>
      {children}
    </a>
  ),
  // Never auto-load images from model output (tracking pixels / data exfiltration). Show a link instead.
  img: ({ src, alt }) =>
    typeof src === "string" && src ? (
      <a href={src} target="_blank" rel="noopener noreferrer nofollow" className={`${styles.mdLink} ${styles.mdImageLink}`}>
        [image{alt ? `: ${alt}` : ""}]
      </a>
    ) : null,
  // Code: block vs inline handled by presence of className
  code: ({ className, children }) => <CodeBlock className={className}>{children}</CodeBlock>,
  // Don't render <pre> wrapper ourselves — CodeBlock owns it
  pre: ({ children }) => <>{children}</>,
  p:          ({ children }) => <p className={styles.mdP}>{children}</p>,
  ul:         ({ children }) => <ul className={styles.mdUl}>{children}</ul>,
  ol:         ({ children }) => <ol className={styles.mdOl}>{children}</ol>,
  li:         ({ children }) => <li className={styles.mdLi}>{children}</li>,
  strong:     ({ children }) => <strong className={styles.mdStrong}>{children}</strong>,
  em:         ({ children }) => <em className={styles.mdEm}>{children}</em>,
  h1:         ({ children }) => <h3 className={`${styles.mdH} ${styles.mdH1}`}>{children}</h3>,
  h2:         ({ children }) => <h3 className={`${styles.mdH} ${styles.mdH2}`}>{children}</h3>,
  h3:         ({ children }) => <h3 className={`${styles.mdH} ${styles.mdH3}`}>{children}</h3>,
  blockquote: ({ children }) => <blockquote className={styles.mdBlockquote}>{children}</blockquote>,
  hr:         () => <hr className={styles.mdHr} />,
  table:      ({ children }) => <div className={styles.mdTableWrap}><table className={styles.mdTable}>{children}</table></div>,
  th:         ({ children }) => <th className={styles.mdTh}>{children}</th>,
  td:         ({ children }) => <td className={styles.mdTd}>{children}</td>,
};

// Detect if text is "plain" (no markdown markers) so we can use word-fade
function isPlainText(text: string): boolean {
  return !/[*_`#\[\]>|~\n]/.test(text);
}

// ---- MarkdownReply: fades in newly appended content ----
function MarkdownReply({ text, streaming }: { text: string; streaming: boolean }) {
  const wrapRef = useRef<HTMLDivElement>(null);

  // Plain text while streaming → use word-fade; otherwise render markdown
  const plain = streaming && isPlainText(text);

  useEffect(() => {
    if (!streaming || plain) return;
    const el = wrapRef.current;
    if (!el) return;
    // Give block nodes that weren't there before a short fade-in.
    el.querySelectorAll<HTMLElement>("p,li,pre,blockquote,h3,tr").forEach((node) => {
      if (node.dataset.seen) return;
      node.dataset.seen = "1";
      node.classList.add(styles.mdNew);
      node.addEventListener("animationend", () => node.classList.remove(styles.mdNew), { once: true });
    });
  });

  if (plain) {
    return <Words text={text} />;
  }

  return (
    <div ref={wrapRef} className={styles.mdBody}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={mdComponents}>
        {text}
      </ReactMarkdown>
    </div>
  );
}

// ---- Copy / Retry bar under each reply ----
/** Stops the reply that is being generated (keeps the text so far). */
function StopButton({ onStop }: { onStop: () => void }) {
  return (
    <button className={`${styles.replyBtn} ${styles.stopBtn}`} aria-label="Stop generating" onClick={onStop}>
      <StopIcon width={11} height={11} />
      <span>Stop</span>
    </button>
  );
}

function ReplyActions({
  text,
  onRegenerate,
  onStop,
  streaming,
}: {
  text: string;
  onRegenerate?: () => void;
  onStop?: () => void;
  streaming?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const handleCopy = async () => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch { /* ignore */ }
  };
  // While the reply streams, the only useful action is to stop it.
  if (streaming && onStop) {
    return (
      <div className={styles.replyActions}>
        <StopButton onStop={onStop} />
      </div>
    );
  }
  return (
    <div className={styles.replyActions}>
      <button
        className={`${styles.replyBtn} ${copied ? styles.replyBtnDone : ""}`}
        aria-label="Copy reply"
        title={copied ? "Copied" : "Copy"}
        onClick={handleCopy}
        disabled={!text || streaming}
      >
        {copied ? <CheckIcon width={16} height={16} /> : <CopyIcon width={16} height={16} />}
        <span>{copied ? "Copied" : "Copy"}</span>
      </button>
      {onRegenerate && (
        <button
          className={styles.replyBtn}
          aria-label="Regenerate reply"
          title="Retry"
          onClick={onRegenerate}
          disabled={streaming}
        >
          <RefreshIcon width={16} height={16} />
          <span>Retry</span>
        </button>
      )}
    </div>
  );
}

// ---- inline editor for the last user message ----
function EditMessage({ initial, onSave, onCancel }: { initial: string; onSave: (text: string) => void; onCancel: () => void }) {
  const [value, setValue] = useState(initial);
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);
  const save = () => {
    const text = value.trim();
    if (text) onSave(text);
  };
  return (
    <div className={styles.editBox}>
      <textarea
        ref={ref}
        className={styles.editInput}
        value={value}
        aria-label="Edit your message"
        rows={Math.min(6, Math.max(1, value.split("\n").length))}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            onCancel();
          } else if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            save();
          }
        }}
      />
      <div className={styles.editActions}>
        <button className={styles.replyBtn} onClick={onCancel}>Cancel</button>
        <button className={`${styles.replyBtn} ${styles.editSend}`} onClick={save} disabled={!value.trim()}>
          Send
        </button>
      </div>
    </div>
  );
}

// ---- main Chat component ----
export default function Chat({
  messages,
  onRegenerate,
  onStop,
  onEditResend,
  streamingId,
}: {
  messages: Msg[];
  onRegenerate?: (replyId: string) => void;
  /** Stop the reply that is streaming (shown on that reply and on the typing indicator). */
  onStop?: () => void;
  /** Replace the user's last message with new text and ask again. */
  onEditResend?: (messageId: string, text: string) => void;
  streamingId?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  // Only the most recent user message can be edited, and not while a reply is still coming.
  const lastUserId = [...messages].reverse().find((m) => m.role === "user")?.id;
  const canEdit = !!onEditResend && !streamingId && !messages.some((m) => m.role === "typing");

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const reduced =
      window.matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.dataset.motion === "off";
    const t = setTimeout(() => el.scrollTo({ top: el.scrollHeight, behavior: reduced ? "auto" : "smooth" }), 60);
    return () => clearTimeout(t);
  }, [messages]);

  return (
    // role="log": screen readers announce new messages as they are added (politely, without interrupting).
    <div
      ref={ref}
      className={`${styles.chat} ${messages.some((m) => m.leaving) ? styles.leavingChat : ""}`}
      role="log"
      aria-label="Conversation"
      aria-relevant="additions"
    >
      {messages.map((m, index) => {
        if (m.role === "user")
          return (
            <div key={m.id} className={`${styles.userWrap} ${m.leaving ? styles.leaving : ""}`} style={m.leaving ? { animationDelay: `${index * 40}ms` } : undefined}>
              {(m.attachments?.length || m.attachmentMeta?.length) ? (
                <div className={styles.userImages}>
                  {(m.attachments ?? m.attachmentMeta!.map((meta, i) => ({ ...meta, id: String(i), dataUrl: undefined }))).map((a) =>
                    a.kind === "image" && a.dataUrl ? (
                      // A local data: URL preview; next/image adds nothing here.
                      // eslint-disable-next-line @next/next/no-img-element
                      <img key={a.id} src={a.dataUrl} alt={a.name} className={styles.userImage} />
                    ) : (
                      <span key={a.id} className={styles.userFile} title={a.name}>
                        <FileIcon width={15} height={15} />
                        <span>{a.kind === "image" ? `Image: ${a.name}` : a.name}</span>
                      </span>
                    )
                  )}
                </div>
              ) : null}
              {editingId === m.id && onEditResend ? (
                <EditMessage
                  initial={m.text ?? ""}
                  onCancel={() => setEditingId(null)}
                  onSave={(text) => {
                    setEditingId(null);
                    onEditResend(m.id, text);
                  }}
                />
              ) : (
                <>
                  {m.text && (
                <div className={`${styles.user} ${m.fromComposer ? styles.fly : ""}`}>
                  <span className="sr-only">You said: </span>
                  <span>{m.text}</span>
                </div>
              )}
                  {canEdit && m.id === lastUserId && m.text && m.text !== "[image]" && (
                    <button className={`${styles.replyBtn} ${styles.editBtn}`} aria-label="Edit message" title="Edit" onClick={() => setEditingId(m.id)}>
                      <PencilIcon width={14} height={14} />
                      <span>Edit</span>
                    </button>
                  )}
                </>
              )}
              {m.context && m.context.iso !== "today" && <span className={styles.contextCaption}>for {m.context.label}</span>}
            </div>
          );

        if (m.role === "reply") {
          const isStreaming = m.id === streamingId;
          return (
            <div key={m.id} className={styles.replyWrap}>
              {m.taskConfirmation && (
                <div className={styles.taskBadge}>
                  <CheckIcon width={13} height={13} />
                  <span>{m.taskConfirmation}</span>
                </div>
              )}
              {/* aria-busy while streaming: the reply is read once, complete, instead of word by word */}
              <div className={styles.reply} aria-busy={isStreaming || undefined}>
                <span className="sr-only">{APP_NAME} said: </span>
                <MarkdownReply text={m.text ?? ""} streaming={isStreaming} />
              </div>
              <ReplyActions
                text={m.text ?? ""}
                onRegenerate={onRegenerate ? () => onRegenerate(m.id) : undefined}
                onStop={onStop}
                streaming={isStreaming}
              />
            </div>
          );
        }

        if (m.role === "error") {
          return (
            <div key={m.id} className={styles.errorWrap} role="alert">
              <p className={styles.errorText}>{m.text || "Something went wrong."}</p>
              {onRegenerate && (
                <button className={styles.replyBtn} aria-label="Try again" onClick={() => onRegenerate(m.id)}>
                  <RefreshIcon width={16} height={16} />
                  <span>Try again</span>
                </button>
              )}
            </div>
          );
        }

        return (
          <div key={m.id} className={styles.typingRow}>
            <div className={styles.typing} role="status" aria-label={`${APP_NAME} is typing`}>
              <i /><i /><i />
            </div>
            {onStop && <StopButton onStop={onStop} />}
          </div>
        );
      })}
    </div>
  );
}
