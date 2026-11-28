/**
 * Turns a (possibly still streaming) markdown reply into plain text that sounds right
 * when read aloud, and splits it into complete sentences for incremental speech.
 */

/** Markdown → speakable text. Safe on partial input: unfinished constructs are dropped, not read out. */
export function toSpeakable(markdown: string): string {
  let s = markdown;
  // Fenced code blocks (finished or still open) are not read aloud.
  s = s.replace(/```[\s\S]*?(```|$)/g, " ");
  // Images and links: keep the visible label only.
  s = s.replace(/!\[([^\]]*)\]\([^)]*\)?/g, "$1");
  s = s.replace(/\[([^\]]*)\]\([^)]*\)?/g, "$1");
  // Bare URLs.
  s = s.replace(/https?:\/\/\S+/g, "link");
  // Headings, quotes, list bullets and numbers at line starts.
  s = s.replace(/^\s{0,3}(#{1,6}|>+|[-*+]|\d+[.)])\s+/gm, "");
  // Table pipes and rules.
  s = s.replace(/^\s*\|?[\s:-]*\|[\s:|-]*$/gm, " ");
  s = s.replace(/\|/g, ", ");
  // Emphasis, inline code and strikethrough markers.
  s = s.replace(/[*_~`]+/g, "");
  // Paragraph breaks become a pause (". "), unless the paragraph already ended with punctuation.
  // That keeps character positions of already-spoken text stable while the reply streams in.
  s = s.replace(/\s*\n+\s*/g, (m: string, offset: number, all: string) =>
    m.includes("\n\n") && !/[.!?:;।॥]$/.test(all.slice(0, offset)) ? ". " : " "
  );
  return s.replace(/\s{2,}/g, " ");
}

// Words that end with a period but don't end a sentence.
const ABBREVIATIONS = new Set([
  "mr", "mrs", "ms", "dr", "prof", "sr", "jr", "st", "vs", "etc", "e.g", "i.e", "a.m", "p.m", "no", "approx", "min", "max", "fig",
]);

/**
 * Returns the complete sentences in `text` starting at `startIndex`, and the index just past the last one.
 * A sentence is only complete once whitespace follows its punctuation, so a still-streaming fragment is left for later.
 */
export function extractCompleteSentences(text: string, startIndex: number): { sentences: string[]; nextIndex: number } {
  const sentences: string[] = [];
  let sentenceStart = startIndex;
  let consumed = startIndex;

  for (let i = startIndex; i < text.length; i++) {
    const ch = text[i];
    if (ch !== "." && ch !== "!" && ch !== "?" && ch !== "।" && ch !== "॥") continue;
    // Swallow runs like "?!" or "..."
    let end = i;
    while (end + 1 < text.length && /[.!?।॥]/.test(text[end + 1])) end++;
    const next = text[end + 1];
    if (next === undefined || !/\s/.test(next)) {
      i = end;
      continue; // "3.5", "example.com", or the stream hasn't caught up yet
    }
    if (ch === ".") {
      const word = text.slice(sentenceStart, i).split(/\s+/).pop()?.toLowerCase() ?? "";
      if (ABBREVIATIONS.has(word) || /^[a-z]$/i.test(word)) {
        i = end;
        continue; // "Dr. Smith", "e.g. this", initials like "J. Doe"
      }
    }
    const sentence = text.slice(sentenceStart, end + 1).trim();
    if (sentence) sentences.push(sentence);
    consumed = end + 1;
    sentenceStart = end + 1;
    i = end;
  }

  return { sentences, nextIndex: consumed };
}
