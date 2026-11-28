/**
 * Turns whatever the Gemini SDK throws into a short, human message + the real HTTP status.
 *
 * The SDK throws an ApiError whose `message` is JSON text. Two shapes exist:
 *   1) Google sent JSON:   {"error":{"code":400,"message":"...","status":"INVALID_ARGUMENT"}}
 *   2) Google sent NON-JSON (HTML page / plain text):
 *        {"error":{"message":"<the body>","code":400,"status":"Bad Request"}}
 * The old code used a regex on the raw text, which broke on shape 2 (it showed `"}}`).
 * Here we parse the JSON properly, strip HTML, and keep the actual reason.
 */

export type ParsedGeminiError = {
  status: number;
  /** short message safe to show in the UI */
  message: string;
  /** Google's status word, e.g. INVALID_ARGUMENT, PERMISSION_DENIED, or the HTTP status text */
  apiStatus: string;
  /** cleaned reason text from Google (no HTML, trimmed) */
  detail: string;
  /** whether the body was JSON (false = HTML/plain text came back) */
  wasJson: boolean;
};

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null;
}

function stripHtml(text: string): string {
  return text
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

export function parseGeminiError(error: unknown, sanitize: (s: string) => string): ParsedGeminiError {
  let status = 500;
  if (isRecord(error)) {
    if (typeof error.status === "number") status = error.status;
    else if (typeof error.statusCode === "number") status = error.statusCode;
    else if (typeof error.code === "number") status = error.code;
  }

  const raw = sanitize(error instanceof Error ? error.message : String(error ?? ""));
  let apiStatus = "";
  let detail = "";
  let wasJson = false;
  let reason = "";

  try {
    const parsed: unknown = JSON.parse(raw);
    const e = isRecord(parsed) && isRecord(parsed.error) ? parsed.error : undefined;
    if (e) {
      // Google's JSON starts with "code"; the SDK's wrapper for a non-JSON body starts with "message".
      wasJson = Object.keys(e)[0] !== "message";
      if (typeof e.code === "number") status = e.code;
      if (typeof e.status === "string") apiStatus = e.status;
      if (typeof e.message === "string") detail = e.message;
      if (Array.isArray(e.details)) {
        for (const d of e.details) {
          if (isRecord(d) && typeof d.reason === "string") reason = d.reason;
        }
      }
    }
  } catch {
    detail = raw;
  }

  // Sometimes Google's JSON body arrives wrapped inside `message` (e.g. odd content-type).
  // Unwrap it so we show the real reason, not raw JSON.
  if (detail.trim().startsWith("{")) {
    try {
      const inner: unknown = JSON.parse(detail);
      const ie = isRecord(inner) && isRecord(inner.error) ? inner.error : undefined;
      if (ie && typeof ie.message === "string") {
        detail = ie.message;
        if (typeof ie.status === "string") apiStatus = ie.status;
        if (typeof ie.code === "number") status = ie.code;
        wasJson = true;
      }
    } catch {
      /* not JSON, keep as is */
    }
  }

  // Google's own JSON uses SNAKE_CASE status words (INVALID_ARGUMENT). If `status` is plain text like
  // "Bad Request", the SDK wrapped a non-JSON body (HTML page / plain text) itself.
  if (apiStatus && !/^[A-Z_]+$/.test(apiStatus)) wasJson = false;

  // The SDK stuffs non-JSON bodies into `message`: clean HTML and the leading "* " Google adds.
  detail = stripHtml(detail).replace(/^\*\s*/, "").slice(0, 220);
  const lower = `${detail} ${apiStatus} ${reason}`.toLowerCase();

  const out = (st: number, message: string): ParsedGeminiError => ({ status: st, message, apiStatus, detail, wasJson });

  if (status === 429 || lower.includes("resource_exhausted") || lower.includes("quota")) {
    return out(
      429,
      lower.includes("quota") || lower.includes("billing")
        ? "This Gemini API key has used up its quota (free-tier limits reset per minute and per day). Try again later, or check the plan at aistudio.google.com."
        : "Gemini is busy with too many requests right now. Wait a moment and try again."
    );
  }
  if (
    reason === "API_KEY_INVALID" ||
    lower.includes("api key not valid") ||
    lower.includes("api key expired") ||
    lower.includes("invalid api key")
  ) {
    return out(400, "Gemini says the API key is invalid or expired. Check GEMINI_API_KEY in .env.local and restart the server.");
  }
  if (lower.includes("location is not supported")) {
    return out(400, "Gemini is not available in your region for this API key.");
  }
  if (status === 401 || status === 403 || lower.includes("permission_denied")) {
    return out(status === 401 ? 401 : 403, "Gemini denied access. Check that the API key is allowed to use the Generative Language API.");
  }
  if (status === 404) {
    return out(404, "The assistant's AI model isn't available for this API key. Check GEMINI_MODEL (or the default in app/api/chat/route.ts).");
  }
  if (/fetch failed|enotfound|econnrefused|econnreset|etimedout|eai_again|network/.test(lower)) {
    return out(502, "The server couldn't reach Gemini. Check its internet connection (or proxy) and try again.");
  }
  if (status === 503 || lower.includes("overloaded") || lower.includes("unavailable")) {
    return out(503, "The assistant is overloaded. Please try again shortly.");
  }
  if (status === 400) {
    const why = (detail && detail.toLowerCase() !== "bad request" ? detail : "").replace(/[.\s]+$/, "");
    if (!wasJson) {
      return out(400, `Gemini returned a 400 error page${why ? `: ${why}` : " with no details"}. Check your API key, model name and network or proxy settings. Run: node scripts/test-gemini.mjs`);
    }
    return out(400, `Gemini rejected the request${why ? `: ${why}` : "."}`);
  }
  return out(
    status >= 400 && status < 600 ? status : 500,
    status >= 500 ? "The assistant ran into a problem. Please try again." : `Gemini error (${status})${detail ? `: ${detail}` : ""}`
  );
}