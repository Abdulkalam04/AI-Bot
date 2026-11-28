/**
 * Text-to-speech queue around window.speechSynthesis, with the browser APIs injected so it can be
 * unit-tested (scripts/test-voice.mjs). React wraps it in hooks/useSpeech.ts.
 *
 * Fixes for real browser problems:
 *  - Voices load late (getVoices() is empty at first): speech waits for `voiceschanged` (max 1.5 s).
 *  - Chrome cuts long utterances off after ~15 s (especially Google online voices): text is split
 *    into short chunks (≤ 160 chars, at sentence/clause/word boundaries) spoken one at a time, and
 *    online voices get a pause()/resume() keep-alive every 10 s.
 *  - Chrome sometimes never fires `end` (garbage-collected utterance, dropped queue): a watchdog
 *    moves on, so the "speaking" state can't get stuck.
 *  - cancel() starts a new generation; late events from cancelled utterances are ignored.
 *  - Best voice per language: exact locale, then same language; prefers natural/Google voices.
 *    If no voice exists for the language (e.g. Kannada on many desktops), nothing is read out in a
 *    wrong-language voice; onNoVoice is called once per language instead.
 */
import { baseLang, normalizeLang } from "./languages";

export interface VoiceLike {
  name: string;
  lang: string;
  localService: boolean;
  default: boolean;
  voiceURI?: string;
}
export interface UtteranceLike {
  text: string;
  lang: string;
  voice: VoiceLike | null;
  rate: number;
  pitch: number;
  volume: number;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
}
export interface SynthLike {
  speaking: boolean;
  pending: boolean;
  paused: boolean;
  getVoices(): VoiceLike[];
  speak(utterance: UtteranceLike): void;
  cancel(): void;
  pause(): void;
  resume(): void;
}

export type SpeechEnv = {
  synth: SynthLike | null;
  createUtterance: (text: string) => UtteranceLike;
  onVoicesChanged: (listener: () => void) => () => void;
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (id: unknown) => void;
  setInterval: (fn: () => void, ms: number) => unknown;
  clearInterval: (id: unknown) => void;
  now: () => number;
  /** Desktop Chrome/Edge: needs the pause/resume keep-alive for online voices. */
  needsKeepAlive: boolean;
};

export type SpeechState = {
  speaking: boolean;
  /** getVoices() returned something (false until the browser has loaded its voice list). */
  voicesReady: boolean;
};

export type SpeechCallbacks = {
  /** The queue finished on its own (not called after cancel()). */
  onIdle?: () => void;
  /** No installed voice can speak this language. Called once per language. */
  onNoVoice?: (lang: string) => void;
};

export const MAX_CHUNK_CHARS = 160;
const VOICE_WAIT_MS = 1500;
const KEEP_ALIVE_MS = 10_000;
const AFTER_CANCEL_DELAY_MS = 120;

const QUALITY_HINT = /google|natural|neural|premium|enhanced|siri|online/i;

/** Picks the best installed voice for a BCP-47 language tag, or null if none speaks that language. */
export function pickVoice(voices: readonly VoiceLike[], lang: string): VoiceLike | null {
  const target = normalizeLang(lang);
  const targetBase = baseLang(lang);
  let best: VoiceLike | null = null;
  let bestScore = -1;
  for (const voice of voices) {
    const vl = normalizeLang(voice.lang || "");
    let score: number;
    if (vl === target) score = 100;
    else if (baseLang(vl) === targetBase) score = 60;
    else continue;
    if (QUALITY_HINT.test(voice.name)) score += 10;
    if (voice.localService) score += 3;
    if (voice.default) score += 2;
    if (score > bestScore) {
      best = voice;
      bestScore = score;
    }
  }
  return best;
}

/** Splits text into speakable chunks of at most `max` characters, at the most natural boundary available. */
export function splitIntoChunks(text: string, max = MAX_CHUNK_CHARS): string[] {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return [];
  const sentences = clean.match(/[^.!?।॥]+(?:[.!?।॥]+|$)/g) ?? [clean];
  const chunks: string[] = [];
  for (const raw of sentences) {
    const sentence = raw.trim();
    if (!sentence) continue;
    if (sentence.length <= max) {
      chunks.push(sentence);
      continue;
    }
    // Long sentence: break at clause punctuation, then at spaces.
    let rest = sentence;
    while (rest.length > max) {
      const window = rest.slice(0, max + 1);
      let cut = Math.max(window.lastIndexOf(", "), window.lastIndexOf("; "), window.lastIndexOf(": "), window.lastIndexOf(" – "), window.lastIndexOf(" - "));
      if (cut < max * 0.4) cut = window.lastIndexOf(" ");
      if (cut <= 0) cut = max; // one enormous word
      chunks.push(rest.slice(0, cut + 1).trim());
      rest = rest.slice(cut + 1).trim();
    }
    if (rest) chunks.push(rest);
  }
  return chunks;
}

type Chunk = { text: string; lang: string };
type Current = { utterance: UtteranceLike; watchdog: unknown; keepAlive: unknown };

export class SpeechController {
  private state: SpeechState = { speaking: false, voicesReady: false };
  private listeners = new Set<() => void>();
  private voices: VoiceLike[] = [];
  private queue: Chunk[] = [];
  private current: Current | null = null;
  private generation = 0;
  private waitingSince: number | null = null;
  private waitTimer: unknown = null;
  private lastCancelAt = -Infinity;
  private noVoiceReported = new Set<string>();
  private unsubscribeVoices: (() => void) | null = null;
  /** Test/debug: every utterance handed to the browser. */
  spoken: UtteranceLike[] = [];

  constructor(private env: SpeechEnv, private callbacks: SpeechCallbacks = {}) {
    this.loadVoices();
    this.unsubscribeVoices = env.synth ? env.onVoicesChanged(() => this.loadVoices()) : null;
  }

  getState = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  setCallbacks(callbacks: SpeechCallbacks) {
    this.callbacks = callbacks;
  }
  get supported() {
    return !!this.env.synth;
  }

  /** The voice that would be used for `lang`; undefined while voices are still loading. */
  voiceFor(lang: string): VoiceLike | null | undefined {
    if (!this.state.voicesReady) return undefined;
    return pickVoice(this.voices, lang);
  }

  isBusy() {
    return this.current !== null || this.queue.length > 0;
  }

  speak(text: string, lang: string) {
    if (!this.env.synth) return;
    const chunks = splitIntoChunks(text);
    if (!chunks.length) return;
    this.queue.push(...chunks.map((chunk) => ({ text: chunk, lang })));
    this.setSpeaking(true);
    this.pump();
  }

  /** Stop speaking now and forget everything queued. onIdle is not called. */
  cancel() {
    this.generation += 1;
    this.queue = [];
    this.clearCurrent();
    if (this.waitTimer !== null) this.env.clearTimeout(this.waitTimer);
    this.waitTimer = null;
    this.waitingSince = null;
    if (this.env.synth) {
      try {
        this.env.synth.cancel();
      } catch {
        // ignore
      }
    }
    this.lastCancelAt = this.env.now();
    this.setSpeaking(false);
  }

  /** Call inside a tap/click: some browsers (iOS Safari) only allow speech first started by a gesture. */
  unlock() {
    const synth = this.env.synth;
    if (!synth) return;
    try {
      const silent = this.env.createUtterance(" ");
      silent.volume = 0;
      synth.speak(silent);
    } catch {
      // ignore
    }
  }

  dispose() {
    this.cancel();
    this.unsubscribeVoices?.();
  }

  // ---- internals ----

  private loadVoices() {
    try {
      this.voices = this.env.synth?.getVoices() ?? [];
    } catch {
      this.voices = [];
    }
    const ready = this.voices.length > 0;
    if (ready !== this.state.voicesReady) {
      this.state = { ...this.state, voicesReady: ready };
      this.listeners.forEach((listener) => listener());
    }
    if (ready && this.waitingSince !== null) {
      this.waitingSince = null;
      if (this.waitTimer !== null) this.env.clearTimeout(this.waitTimer);
      this.waitTimer = null;
      this.pump();
    }
  }

  private setSpeaking(speaking: boolean) {
    if (speaking === this.state.speaking) return;
    this.state = { ...this.state, speaking };
    this.listeners.forEach((listener) => listener());
  }

  private pump() {
    const synth = this.env.synth;
    if (!synth || this.current) return;

    if (this.queue.length === 0) {
      if (this.state.speaking) {
        this.setSpeaking(false);
        this.callbacks.onIdle?.();
      }
      return;
    }

    // Voices not loaded yet: wait for `voiceschanged`, but not forever (some browsers never fire it).
    if (this.voices.length === 0) {
      if (this.waitingSince === null) this.waitingSince = this.env.now();
      if (this.env.now() - this.waitingSince < VOICE_WAIT_MS) {
        if (this.waitTimer === null) {
          this.waitTimer = this.env.setTimeout(() => {
            this.waitTimer = null;
            this.loadVoices();
            this.pump();
          }, VOICE_WAIT_MS);
        }
        return;
      }
    }

    // Chrome can drop an utterance spoken immediately after cancel(): give it a moment.
    const sinceCancel = this.env.now() - this.lastCancelAt;
    if (sinceCancel < AFTER_CANCEL_DELAY_MS) {
      if (this.waitTimer === null) {
        this.waitTimer = this.env.setTimeout(() => {
          this.waitTimer = null;
          this.pump();
        }, AFTER_CANCEL_DELAY_MS - sinceCancel);
      }
      return;
    }

    const chunk = this.queue.shift()!;
    const voice = this.voices.length ? pickVoice(this.voices, chunk.lang) : null;
    if (this.voices.length && !voice) {
      // Reading Kannada text with an English voice is unintelligible: skip it and say why once.
      if (!this.noVoiceReported.has(chunk.lang)) {
        this.noVoiceReported.add(chunk.lang);
        this.callbacks.onNoVoice?.(chunk.lang);
      }
      this.queue = this.queue.filter((queued) => queued.lang !== chunk.lang);
      this.pump();
      return;
    }

    const generation = this.generation;
    const utterance = this.env.createUtterance(chunk.text);
    utterance.lang = chunk.lang;
    if (voice) utterance.voice = voice;
    utterance.rate = 1;
    utterance.pitch = 1;
    utterance.volume = 1;

    const done = () => {
      if (generation !== this.generation || this.current?.utterance !== utterance) return;
      this.clearCurrent();
      this.pump();
    };
    utterance.onstart = () => {
      if (generation === this.generation) this.setSpeaking(true);
    };
    utterance.onend = done;
    utterance.onerror = done; // "interrupted"/"canceled" after cancel() are filtered by the generation check

    // Generous estimate of how long this chunk can take (≈ 7 chars/s). If the browser still says it is
    // speaking, allow two half-length extensions (a slow voice); otherwise the `end` event was lost or
    // Chrome is stuck "speaking": cancel and move on. Worst case for a short chunk: 8 + 4 + 4 = 16 s.
    const budget = Math.max(8000, chunk.text.length * 140);
    let extensions = 0;
    const onWatchdog = () => {
      if (generation !== this.generation || this.current?.utterance !== utterance) return;
      if (synth.speaking && extensions < 2) {
        extensions += 1;
        this.current.watchdog = this.env.setTimeout(onWatchdog, budget / 2);
        return;
      }
      try {
        synth.cancel();
      } catch {
        // ignore
      }
      done();
    };
    const watchdog = this.env.setTimeout(onWatchdog, budget);

    const keepAlive =
      this.env.needsKeepAlive && voice && !voice.localService
        ? this.env.setInterval(() => {
            if (synth.speaking && !synth.paused) {
              synth.pause();
              synth.resume();
            }
          }, KEEP_ALIVE_MS)
        : null;

    this.current = { utterance, watchdog, keepAlive };
    this.setSpeaking(true);
    try {
      if (synth.paused) synth.resume();
      this.spoken.push(utterance);
      synth.speak(utterance);
    } catch {
      done();
    }
  }

  private clearCurrent() {
    const current = this.current;
    this.current = null;
    if (!current) return;
    this.env.clearTimeout(current.watchdog);
    if (current.keepAlive !== null) this.env.clearInterval(current.keepAlive);
    current.utterance.onstart = null;
    current.utterance.onend = null;
    current.utterance.onerror = null;
  }
}
