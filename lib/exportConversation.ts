import type { Conversation } from "./history";
import { APP_NAME } from "./config";

export type ExportFormat = "md" | "txt";

const speaker = (role: string) => (role === "user" ? "You" : APP_NAME);

function stamp(ms: number) {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Markdown: replies keep their formatting, user messages are quoted as plain text. */
export function toMarkdown(c: Conversation, now = Date.now()): string {
  const lines = [`# ${c.title || "Conversation"}`, "", `_Exported from ${APP_NAME} on ${stamp(now)} · started ${stamp(c.createdAt)}_`, ""];
  for (const m of c.messages) {
    if (m.role !== "user" && m.role !== "reply") continue;
    lines.push(`**${speaker(m.role)}:**`, "");
    // User text is plain: escape characters Markdown would treat as formatting.
    lines.push(m.role === "user" ? (m.text ?? "").replace(/([\\`*_#[\]>|])/g, "\\$1") : (m.text ?? "").trim());
    if (m.taskConfirmation) lines.push("", `_${m.taskConfirmation}_`);
    lines.push("", "---", "");
  }
  return lines.join("\n").replace(/\n---\n\n$/, "\n");
}

/** Strips Markdown down to readable plain text. */
export function stripMarkdown(md: string): string {
  return md
    .replace(/```[a-z]*\n?([\s\S]*?)```/g, "$1")
    .replace(/!\[([^\]]*)\]\(([^)]*)\)/g, "$1 ($2)")
    .replace(/\[([^\]]+)\]\(([^)]*)\)/g, "$1 ($2)")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^>\s?/gm, "")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/(^|[^*])\*(?!\s)(.+?)\*(?!\*)/g, "$1$2")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/^\s*[-*+]\s+/gm, "• ")
    .trim();
}

export function toText(c: Conversation, now = Date.now()): string {
  const lines = [c.title || "Conversation", `Exported from ${APP_NAME} on ${stamp(now)}`, ""];
  for (const m of c.messages) {
    if (m.role !== "user" && m.role !== "reply") continue;
    lines.push(`${speaker(m.role)}:`, m.role === "user" ? (m.text ?? "") : stripMarkdown(m.text ?? ""), "");
  }
  return lines.join("\n").trimEnd() + "\n";
}

export function exportFilename(c: Conversation, format: ExportFormat, now = Date.now()) {
  const slug =
    (c.title || "conversation")
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^\p{L}\p{N}]+/gu, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "conversation";
  return `${APP_NAME.toLowerCase()}-${slug}-${stamp(now).slice(0, 10)}.${format}`;
}

/** Saves the conversation as a file (works offline: no server round trip). */
export function downloadConversation(c: Conversation, format: ExportFormat) {
  const body = format === "md" ? toMarkdown(c) : toText(c);
  const blob = new Blob([body], { type: format === "md" ? "text/markdown;charset=utf-8" : "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = exportFilename(c, format);
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
