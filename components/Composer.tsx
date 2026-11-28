"use client";
import { useLayoutEffect, useRef, useState } from "react";
import { ArrowUpIcon, CalendarIcon, MicIcon, StopIcon, PaperclipIcon, XIcon, SpeakerOffIcon, FileIcon } from "./Icons";
import { ACCEPT, LIMITS, formatSize, type Attachment } from "@/lib/attachments";
import styles from "./Composer.module.css";
import { APP_NAME } from "@/lib/config";
import type { RefObject } from "react";

export type CaretInfo = {
  /** caret x on screen */
  x: number;
  /** the composer card's edges on screen */
  cardTop: number;
  cardLeft: number;
  cardRight: number;
  /** the box has text in it */
  hasText: boolean;
};

let measureCanvas: HTMLCanvasElement | null = null;
/** Caret x position: width of the text before the caret on its line (canvas measureText: no layout work). */
function caretX(el: HTMLTextAreaElement): number {
  const style = getComputedStyle(el);
  measureCanvas ??= document.createElement("canvas");
  const ctx = measureCanvas.getContext("2d");
  const rect = el.getBoundingClientRect();
  const left = rect.left + parseFloat(style.paddingLeft || "0");
  if (!ctx) return left;
  ctx.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  const before = el.value.slice(0, el.selectionStart ?? el.value.length);
  const line = before.slice(before.lastIndexOf("\n") + 1);
  const usable = Math.max(1, el.clientWidth - parseFloat(style.paddingLeft || "0") - parseFloat(style.paddingRight || "0"));
  const width = ctx.measureText(line).width;
  return left + (width > usable ? width % usable : width); // wrapped lines: approximate
}

type Props = {
  value: string;
  onChange: (v: string) => void;
  onSend: () => void;
  onStop?: () => void;
  streaming?: boolean;
  onVoice?: () => void;
  className?: string;
  /** Lets the parent focus the text field (e.g. after "New chat"). */
  inputRef?: RefObject<HTMLTextAreaElement | null>;
  /** Where the text cursor is (screen coordinates), so the mascot can watch you type. null = not typing. */
  onCaret?: (caret: CaretInfo | null) => void;
  onMic?: () => void;
  micListening?: boolean;
  micSupported?: boolean;
  /** A reply is being read aloud: show a "Stop speaking" button. */
  speaking?: boolean;
  onStopSpeaking?: () => void;
  contextLabel?: string;
  contextOpen?: boolean;
  onContextToggle?: () => void;
  contextButtonRef?: RefObject<HTMLButtonElement | null>;
  interim?: string;
  /** Files attached to the next message (images, PDFs, text files). */
  attachments?: Attachment[];
  /** Files picked, dropped or pasted: the parent checks and reads them. */
  onAddFiles?: (files: File[]) => void;
  onRemoveAttachment?: (id: string) => void;
};

export default function Composer({
  value, onChange, onSend, onStop, streaming = false,
  className = "", inputRef, onCaret, onMic, micListening = false,
  micSupported = true, speaking = false, onStopSpeaking, contextLabel = "Today", contextOpen = false,
  onContextToggle, contextButtonRef, interim = "",
  attachments = [], onAddFiles, onRemoveAttachment,
}: Props) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const canSend = value.trim().length > 0 || interim.trim().length > 0 || attachments.length > 0;
  const displayValue = value + (interim ? `${value && !value.endsWith(" ") ? " " : ""}${interim}` : "");

  // The text box grows with its content (up to ~6 lines). CSS `field-sizing: content` does it without
  // JavaScript where supported (Chrome 123+); elsewhere, size it here.
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);

  /** Tell the parent where the caret is (or that typing stopped). */
  const reportCaret = () => {
    const el = textareaRef.current;
    const card = cardRef.current;
    if (!onCaret || !el || !card) return;
    if (document.activeElement !== el) {
      onCaret(null);
      return;
    }
    const box = card.getBoundingClientRect();
    onCaret({ x: caretX(el), cardTop: box.top, cardLeft: box.left, cardRight: box.right, hasText: el.value.trim().length > 0 });
  };
  // Text can also change without a key press (sent, dictation, cleared).
  useLayoutEffect(reportCaret, [displayValue]); // eslint-disable-line react-hooks/exhaustive-deps
  const setTextarea = (el: HTMLTextAreaElement | null) => {
    textareaRef.current = el;
    if (inputRef) inputRef.current = el;
  };
  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el || (typeof CSS !== "undefined" && CSS.supports("field-sizing", "content"))) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 150)}px`;
  }, [displayValue]);

  const addFiles = (files: FileList | File[] | null | undefined) => {
    const list = files ? [...files] : [];
    if (list.length) onAddFiles?.(list);
    if (fileRef.current) fileRef.current.value = "";
  };

  return (
    <div
      ref={cardRef}
      className={`${styles.card} ${dragging ? styles.dropping : ""} ${className}`}
      // drop files from your computer onto the box
      onDragOver={(e) => {
        if (![...e.dataTransfer.types].includes("Files")) return;
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false);
      }}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        setDragging(false);
        addFiles(e.dataTransfer.files);
      }}
    >
      {dragging && <div className={styles.dropHint} aria-hidden="true">Drop to attach</div>}
      {/* attachments above the text field: image thumbnails, file chips */}
      {attachments.length > 0 && (
        <div className={styles.thumbRow}>
          {attachments.map((a) =>
            a.kind === "image" ? (
              <div key={a.id} className={styles.thumb}>
                {/* A local data: URL preview; next/image adds nothing here. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={a.dataUrl} alt={a.name} className={styles.thumbImg} />
                <button type="button" className={styles.thumbRemove} aria-label={`Remove ${a.name}`} onClick={() => onRemoveAttachment?.(a.id)}>
                  <XIcon width={10} height={10} />
                </button>
              </div>
            ) : (
              <div key={a.id} className={styles.fileChip} title={a.name}>
                <span className={styles.fileIcon} data-kind={a.kind}><FileIcon width={16} height={16} /></span>
                <span className={styles.fileText}>
                  <span className={styles.fileName}>{a.name}</span>
                  <span className={styles.fileMeta}>{a.kind === "pdf" ? "PDF" : "Text"} · {formatSize(a.size)}</span>
                </span>
                <button type="button" className={styles.thumbRemove} aria-label={`Remove ${a.name}`} onClick={() => onRemoveAttachment?.(a.id)}>
                  <XIcon width={10} height={10} />
                </button>
              </div>
            )
          )}
        </div>
      )}

      <textarea
        ref={setTextarea}
        className={styles.input}
        rows={1}
        aria-label={`Message ${APP_NAME}`}
        value={displayValue}
        placeholder={micListening ? "Listening…" : `Ask ${APP_NAME} anything`}
        // While dictating, the field shows live (interim) words. Typing then would bake those
        // half-recognised words into the text and the final transcript would add them again,
        // so the field is read-only until dictation stops.
        readOnly={micListening}
        aria-readonly={micListening}
        onChange={(e) => onChange(e.target.value)}
        onPaste={(e) => {
          // pasted files/screenshots become attachments; pasted text behaves normally
          if (e.clipboardData.files.length) {
            e.preventDefault();
            addFiles(e.clipboardData.files);
          }
        }}
        onFocus={reportCaret}
        onBlur={() => onCaret?.(null)}
        onSelect={reportCaret /* caret moved: typing, arrow keys, clicks */}
        onKeyDown={(e) => {
          // Enter sends; Shift+Enter makes a new line.
          // Don't send while an IME (Hindi, Chinese, Japanese, ...) is still composing a word.
          if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing || e.keyCode === 229) return;
          e.preventDefault();
          if (canSend && !streaming) onSend();
        }}
        enterKeyHint="send"
      />
      <div className={styles.row}>
        <button
          className={`${styles.tool} ${micListening ? styles.listening : ""} ${!micSupported ? styles.unsupported : ""}`}
          aria-label={!micSupported ? "Dictation isn't supported in this browser" : micListening ? "Stop dictation" : "Dictate"}
          title={!micSupported ? "Dictation isn't supported in this browser. Type instead." : micListening ? "Stop" : "Speak instead of typing"}
          aria-pressed={micListening}
          onClick={onMic}
        >
          <MicIcon />
          {micListening && <span className={styles.rec} />}
        </button>
        <button
          ref={contextButtonRef}
          className={`${styles.tool} ${styles.today}`}
          aria-haspopup="listbox"
          aria-expanded={contextOpen}
          onClick={onContextToggle}
        >
          <CalendarIcon /><span>{contextLabel}</span>
        </button>
        {speaking && (
          <button className={`${styles.tool} ${styles.listening}`} aria-label="Stop speaking" title="Stop speaking" onClick={onStopSpeaking}>
            <SpeakerOffIcon />
          </button>
        )}

        {/* attach button */}
        <button
          type="button"
          className={`${styles.tool} ${attachments.length >= LIMITS.maxFiles ? styles.attachDisabled : ""}`}
          aria-label="Attach files"
          title="Attach images, PDFs or text files"
          disabled={attachments.length >= LIMITS.maxFiles}
          onClick={() => fileRef.current?.click()}
        >
          <PaperclipIcon />
          {attachments.length > 0 && <span className={styles.attachBadge}>{attachments.length}</span>}
        </button>
        <input
          ref={fileRef}
          type="file"
          accept={ACCEPT}
          multiple
          className={styles.fileInput}
          aria-label="Choose files to attach"
          onChange={(e) => addFiles(e.target.files)}
        />

        {streaming ? (
          <button className={`${styles.send} ${styles.stop}`} aria-label="Stop" onClick={onStop}>
            <StopIcon width={15} height={15} />
          </button>
        ) : (
          <button
            className={`${styles.send} ${canSend ? styles.on : ""}`}
            aria-label="Send"
            disabled={!canSend}
            onClick={onSend}
          >
            <ArrowUpIcon width={17} height={17} />
          </button>
        )}
      </div>
    </div>
  );
}
