/**
 * Files you attach to a message: images, PDFs, and text-like files (notes, code, CSV, JSON, …).
 * Images and PDFs go to Gemini as inline data (it reads them natively); text files are sent as text.
 */

export type AttachmentKind = "image" | "pdf" | "text";

export type Attachment = {
  id: string;
  name: string;
  size: number;
  kind: AttachmentKind;
  mimeType: string;
  /** images and PDFs */
  base64?: string;
  /** images: preview */
  dataUrl?: string;
  /** text files */
  text?: string;
};

/** Just enough to show what was attached after a reload (the contents aren't stored). */
export type AttachmentMeta = { name: string; kind: AttachmentKind };

export const LIMITS = {
  maxFiles: 5,
  imageBytes: 5 * 1024 * 1024,
  pdfBytes: 10 * 1024 * 1024,
  textBytes: 1024 * 1024,
  totalBytes: 15 * 1024 * 1024,
};

/** Image types Gemini reads. */
export const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"] as const;

/** File extensions read as text. */
const TEXT_EXTENSIONS = new Set([
  "txt", "md", "markdown", "csv", "tsv", "json", "jsonl", "xml", "yaml", "yml", "toml", "ini", "log", "env",
  "html", "htm", "css", "scss", "js", "jsx", "mjs", "cjs", "ts", "tsx", "py", "rb", "php", "java", "kt", "swift",
  "go", "rs", "c", "h", "cpp", "hpp", "cc", "cs", "m", "sh", "bash", "zsh", "ps1", "sql", "r", "lua", "dart", "vue",
  "svelte", "tex", "rtf", "srt", "vtt",
]);
const OFFICE = /\.(docx?|xlsx?|pptx?|odt|ods|odp|pages|numbers|key)$/i;

/** What the file picker offers (anything else is rejected with a clear message). */
export const ACCEPT = [...IMAGE_TYPES, "application/pdf", "text/*", ...[...TEXT_EXTENSIONS].map((e) => `.${e}`)].join(",");

const extension = (name: string) => (name.includes(".") ? name.split(".").pop()!.toLowerCase() : "");

export function classify(file: { name: string; type: string }): AttachmentKind | null {
  if ((IMAGE_TYPES as readonly string[]).includes(file.type)) return "image";
  if (file.type === "application/pdf" || extension(file.name) === "pdf") return "pdf";
  if (file.type.startsWith("text/") || TEXT_EXTENSIONS.has(extension(file.name)) || file.type === "application/json") return "text";
  return null;
}

export function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** Why a file can't be attached, or null if it's fine. */
export function rejectReason(file: { name: string; type: string; size: number }, current: Attachment[]): string | null {
  const kind = classify(file);
  if (!kind) {
    if (OFFICE.test(file.name)) return `${file.name}: Word, Excel and PowerPoint files can't be read yet. Save it as PDF (or CSV for spreadsheets) and attach that.`;
    return `${file.name}: this type isn't supported. Attach images, PDFs, or text files (txt, md, csv, json, code…).`;
  }
  if (current.length >= LIMITS.maxFiles) return `You can attach up to ${LIMITS.maxFiles} files per message.`;
  const max = kind === "image" ? LIMITS.imageBytes : kind === "pdf" ? LIMITS.pdfBytes : LIMITS.textBytes;
  if (file.size > max) return `${file.name}: ${kind === "text" ? "text files" : kind === "pdf" ? "PDFs" : "images"} must be under ${formatSize(max)}.`;
  const total = current.reduce((sum, a) => sum + a.size, 0) + file.size;
  if (total > LIMITS.totalBytes) return `Attachments can add up to ${formatSize(LIMITS.totalBytes)} per message.`;
  return null;
}

const readAs = (file: File, how: "dataUrl" | "text") =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(new Error(`Couldn't read ${file.name}`));
    if (how === "text") reader.readAsText(file);
    else reader.readAsDataURL(file);
  });

export async function readAttachment(file: File): Promise<Attachment> {
  const kind = classify(file)!;
  const id = `a_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  if (kind === "text") {
    return { id, name: file.name, size: file.size, kind, mimeType: "text/plain", text: await readAs(file, "text") };
  }
  const dataUrl = await readAs(file, "dataUrl");
  const base64 = dataUrl.split(",")[1] ?? "";
  const mimeType = kind === "pdf" ? "application/pdf" : file.type;
  return { id, name: file.name, size: file.size, kind, mimeType, base64, ...(kind === "image" ? { dataUrl } : {}) };
}

/** Wire format for /api/chat: images stay `images`, PDFs and text files go in `files`. */
export function toApi(attachments: Attachment[]) {
  const images = attachments.filter((a) => a.kind === "image").map((a) => ({ base64: a.base64!, mimeType: a.mimeType }));
  const files = attachments
    .filter((a) => a.kind !== "image")
    .map((a) => (a.kind === "pdf" ? { name: a.name, mimeType: a.mimeType, base64: a.base64! } : { name: a.name, mimeType: "text/plain", text: a.text! }));
  return { ...(images.length ? { images } : {}), ...(files.length ? { files } : {}) };
}

/** A short placeholder for history text, e.g. "[image] [file: report.pdf]". */
export function attachmentMarker(list: Array<{ name: string; kind: AttachmentKind }>) {
  return list.map((a) => (a.kind === "image" ? "[image]" : `[file: ${a.name}]`)).join(" ");
}
