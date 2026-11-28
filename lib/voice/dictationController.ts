/**
 * Speech-to-text session manager around the Web Speech API (SpeechRecognition).
 * Plain TypeScript with the browser APIs injected, so it can be unit-tested without a microphone
 * (see scripts/test-voice.mjs). React wraps it in hooks/useDictation.ts.
 *
 * A "session" runs from start() until the user is done. Inside a session the browser recogniser
 * may be restarted several times, because Chrome ends recognition on its own after silence or a
 * network blip. Rules that keep this safe:
 *  - one recogniser instance at a time; a new one is created only after the old one fired `end`
 *    (never start() on a running instance → no InvalidStateError "already started");
 *  - restarts back off (150 → 300 → 600 ms) and stop after 3 quick failures or 3 network errors;
 *  - no speech at all for `idleTimeoutMs` ends the session ("idle") instead of listening forever;
 *  - every async step checks a session generation number, so cancel() really cancels.
 */
import { languageName } from "./languages";

// ---- minimal Web Speech API shapes (lib.dom doesn't ship them) ----
export interface RecognitionAlternativeLike { transcript: string }
export interface RecognitionResultLike { readonly isFinal: boolean; readonly length: number; [index: number]: RecognitionAlternativeLike }
export interface RecognitionResultListLike { readonly length: number; [index: number]: RecognitionResultLike }
export interface RecognitionEventLike { readonly resultIndex: number; readonly results: RecognitionResultListLike }
export interface RecognitionErrorEventLike { readonly error: string; readonly message?: string }
export interface RecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onresult: ((event: RecognitionEventLike) => void) | null;
  onerror: ((event: RecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
export type RecognitionConstructor = new () => RecognitionLike;

export type DictationMode =
  /** Composer mic: text goes into the input; the session ends after a longer pause. */
  | "dictation"
  /** Voice mode: one utterance per session, delivered via onUtterance after a short pause. */
  | "conversation";

export type DictationStatus = "idle" | "requesting" | "starting" | "listening";

export type DictationErrorCode =
  | "not-allowed"
  | "service-not-allowed"
  | "audio-capture"
  | "in-use"
  | "insecure"
  | "network"
  | "no-speech"
  | "aborted"
  | "language-not-supported"
  | "unsupported"
  | "keeps-stopping"
  | "unknown";

export type DictationError = { code: DictationErrorCode; message: string; fatal: boolean };

export type EndReason = "utterance" | "stopped" | "idle" | "error";

export type DictationState = {
  status: DictationStatus;
  /** Words recognised so far in this session (final results). */
  transcript: string;
  /** Words still being recognised (may change). */
  interim: string;
  error: DictationError | null;
};

export type DictationCallbacks = {
  /** Every recognised piece: `interim` pieces may still change, final ones won't. */
  onTranscript?: (text: string, interim: boolean) => void;
  /** Conversation mode: the user finished an utterance. */
  onUtterance?: (text: string) => void;
  /** A session ended (not called after cancel()). */
  onSessionEnd?: (reason: EndReason, text: string) => void;
  /** An error worth telling the user about. */
  onError?: (error: DictationError) => void;
};

export type DictationEnv = {
  Recognition: RecognitionConstructor | null;
  /** Ask for microphone permission. Rejects with a DOMException-like { name } on failure. */
  requestMicrophone: () => Promise<void>;
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (id: unknown) => void;
  now: () => number;
};

export type DictationTimings = {
  /** Pause after speech that ends an utterance in conversation mode. */
  conversationPauseMs: number;
  /** Pause after speech that ends composer dictation. */
  dictationPauseMs: number;
  /** No speech at all for this long ends the session. */
  conversationIdleMs: number;
  dictationIdleMs: number;
  /** If the browser never fires `end` after stop(), finish anyway. */
  stopGraceMs: number;
};

export const DEFAULT_TIMINGS: DictationTimings = {
  conversationPauseMs: 1800,
  dictationPauseMs: 3000,
  conversationIdleMs: 60_000,
  dictationIdleMs: 12_000,
  stopGraceMs: 1500,
};

const MAX_QUICK_FAILURES = 3;
const MAX_NETWORK_FAILURES = 3;
const QUICK_FAILURE_MS = 1000;

/** Maps a SpeechRecognition `error` code to a clear message. */
export function recognitionError(code: string, lang: string): DictationError {
  switch (code) {
    case "not-allowed":
      return { code, fatal: true, message: "Microphone access is blocked. Click the icon at the left of the address bar, allow the microphone, then try again." };
    case "service-not-allowed":
      return { code, fatal: true, message: "This browser refused to start its speech recognition service. Try Chrome or Edge, and check that the page is on https or localhost." };
    case "audio-capture":
      return { code, fatal: true, message: "No microphone was found. Connect one, or check your system's sound input settings." };
    case "network":
      return { code, fatal: false, message: "Speech recognition needs an internet connection (Chrome sends your audio to Google to transcribe it). Check your connection and try again." };
    case "no-speech":
      return { code, fatal: false, message: "I didn't hear anything. Tap to try again." };
    case "aborted":
      return { code, fatal: false, message: "" };
    case "language-not-supported":
      return { code, fatal: true, message: `Speech recognition doesn't support ${languageName(lang)} in this browser. Choose another voice language in Settings.` };
    default:
      return { code: "unknown", fatal: false, message: "Speech recognition stopped unexpectedly. Tap to try again." };
  }
}

/** Maps a getUserMedia failure to a clear message. */
export function microphoneError(error: unknown): DictationError {
  const name = error && typeof error === "object" && "name" in error ? String((error as { name: unknown }).name) : "";
  if (name === "NotAllowedError" || name === "PermissionDeniedError") return recognitionError("not-allowed", "");
  if (name === "NotFoundError" || name === "DevicesNotFoundError" || name === "OverconstrainedError") return recognitionError("audio-capture", "");
  if (name === "NotReadableError" || name === "TrackStartError" || name === "AbortError") {
    return { code: "in-use", fatal: true, message: "The microphone is being used by another app or tab. Close it and try again." };
  }
  if (name === "SecurityError" || name === "NotSupportedError" || name === "TypeError") {
    return { code: "insecure", fatal: true, message: "The microphone can only be used on a secure page (https or localhost)." };
  }
  return { code: "unknown", fatal: true, message: "Couldn't turn on the microphone. Check your browser's site settings and try again." };
}

export const UNSUPPORTED_ERROR: DictationError = {
  code: "unsupported",
  fatal: true,
  message: "Speech recognition isn't supported in this browser (try Chrome or Edge). You can keep typing.",
};

type Session = {
  id: number;
  lang: string;
  mode: DictationMode;
  finalText: string;
  interim: string;
  heardSpeech: boolean;
  quickFailures: number;
  networkFailures: number;
  finishing: EndReason | null;
};

export class DictationController {
  private state: DictationState = { status: "idle", transcript: "", interim: "", error: null };
  private listeners = new Set<() => void>();
  private session: Session | null = null;
  private sessionCounter = 0;
  private rec: RecognitionLike | null = null;
  private recStartedAt = 0;
  private recError: string | null = null;
  private pauseTimer: unknown = null;
  private idleTimer: unknown = null;
  private restartTimer: unknown = null;
  private graceTimer: unknown = null;
  /** Debug/test counter: how many recognisers were created. */
  instancesCreated = 0;

  constructor(
    private env: DictationEnv,
    private callbacks: DictationCallbacks = {},
    private timings: DictationTimings = DEFAULT_TIMINGS
  ) {}

  // ---- external store API (for useSyncExternalStore) ----
  getState = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  setCallbacks(callbacks: DictationCallbacks) {
    this.callbacks = callbacks;
  }
  get supported() {
    return !!this.env.Recognition;
  }
  get active() {
    return this.session !== null;
  }

  private set(patch: Partial<DictationState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((listener) => listener());
  }

  /** Ask for microphone permission without starting recognition. Resolves to an error, or null when allowed. */
  async requestPermission(): Promise<DictationError | null> {
    try {
      await this.env.requestMicrophone();
      return null;
    } catch (error) {
      return microphoneError(error);
    }
  }

  /**
   * Start a listening session. Does nothing (returns false) if one is already running,
   * so a double tap can't start two recognisers.
   */
  async start(lang: string, mode: DictationMode): Promise<boolean> {
    if (this.session) return false;
    if (!this.env.Recognition) {
      this.set({ error: UNSUPPORTED_ERROR });
      this.callbacks.onError?.(UNSUPPORTED_ERROR);
      return false;
    }
    const session: Session = {
      id: ++this.sessionCounter,
      lang,
      mode,
      finalText: "",
      interim: "",
      heardSpeech: false,
      quickFailures: 0,
      networkFailures: 0,
      finishing: null,
    };
    this.session = session;
    this.set({ status: "requesting", transcript: "", interim: "", error: null });

    const permissionError = await this.requestPermission();
    if (this.session !== session) return false; // cancelled while the permission prompt was open
    if (permissionError) {
      this.fail(permissionError);
      return false;
    }

    this.idleTimer = this.env.setTimeout(
      () => this.session === session && !session.heardSpeech && this.finish("idle"),
      mode === "conversation" ? this.timings.conversationIdleMs : this.timings.dictationIdleMs
    );
    this.spawn(session);
    return true;
  }

  /** Stop listening and keep what was said (conversation mode delivers it as an utterance). */
  stop() {
    const session = this.session;
    if (!session) return;
    this.finish(session.mode === "conversation" ? "utterance" : "stopped");
  }

  /** Stop listening and throw away anything not yet delivered. No callbacks fire. */
  cancel() {
    this.session = null;
    this.clearTimers();
    this.detach();
    this.set({ status: "idle", interim: "", transcript: "" });
  }

  clearError() {
    if (this.state.error) this.set({ error: null });
  }

  // ---- internals ----

  private spawn(session: Session) {
    const Recognition = this.env.Recognition;
    if (!Recognition || this.session !== session) return;
    const rec = new Recognition();
    this.instancesCreated += 1;
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    rec.lang = session.lang;
    rec.onstart = () => {
      if (this.rec === rec) this.set({ status: "listening" });
    };
    rec.onresult = (event) => this.rec === rec && this.handleResult(session, event);
    rec.onerror = (event) => {
      if (this.rec === rec) this.recError = event.error;
    };
    rec.onend = () => this.rec === rec && this.handleEnd(session);

    this.rec = rec;
    this.recError = null;
    this.recStartedAt = this.env.now();
    this.set({ status: "starting" });
    try {
      rec.start();
    } catch {
      // Shouldn't happen with a fresh instance; treat it as a quick failure.
      this.rec = null;
      this.detachHandlers(rec);
      this.scheduleRestart(session, "unknown");
    }
  }

  private handleResult(session: Session, event: RecognitionEventLike) {
    let finalPiece = "";
    let interim = "";
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const result = event.results[i];
      const text = result[0]?.transcript ?? "";
      if (result.isFinal) finalPiece += text;
      else interim += text;
    }
    if (finalPiece.trim()) {
      session.finalText = joinWords(session.finalText, finalPiece);
      this.callbacks.onTranscript?.(finalPiece.trim(), false);
    }
    if (interim.trim()) this.callbacks.onTranscript?.(interim.trim(), true);
    session.interim = interim.trim();
    if (finalPiece.trim() || interim.trim()) {
      session.heardSpeech = true;
      session.quickFailures = 0;
      session.networkFailures = 0;
      this.clearTimer("idleTimer");
      // Each new word pushes the end-of-utterance pause back.
      this.clearTimer("pauseTimer");
      this.pauseTimer = this.env.setTimeout(
        () => this.session === session && this.finish(session.mode === "conversation" ? "utterance" : "stopped"),
        session.mode === "conversation" ? this.timings.conversationPauseMs : this.timings.dictationPauseMs
      );
    }
    this.set({ transcript: session.finalText, interim: session.interim });
  }

  private handleEnd(session: Session) {
    const code = this.recError;
    this.recError = null;
    const rec = this.rec;
    this.rec = null;
    if (rec) this.detachHandlers(rec);
    this.clearTimer("graceTimer");
    if (this.session !== session) return;

    if (session.finishing) {
      this.complete(session);
      return;
    }

    const error = code ? recognitionError(code, session.lang) : null;
    if (error?.fatal) {
      this.fail(error);
      return;
    }

    // Conversation mode: if Chrome ended right after the user spoke, that *is* the end of the utterance.
    if (session.mode === "conversation" && (session.finalText || session.interim)) {
      session.finishing = "utterance";
      this.complete(session);
      return;
    }

    // Ended on its own (silence, network blip, no-speech): restart safely.
    this.scheduleRestart(session, code);
  }

  private scheduleRestart(session: Session, code: string | null) {
    const lived = this.env.now() - this.recStartedAt;
    if (code === "network") session.networkFailures += 1;
    if (lived < QUICK_FAILURE_MS && code !== "no-speech") session.quickFailures += 1;
    else session.quickFailures = 0;

    if (session.networkFailures >= MAX_NETWORK_FAILURES) {
      this.fail(recognitionError("network", session.lang));
      return;
    }
    if (session.quickFailures >= MAX_QUICK_FAILURES) {
      const base = code ? recognitionError(code, session.lang) : null;
      this.fail({
        code: "keeps-stopping",
        fatal: true,
        message: base?.message || "Speech recognition keeps stopping. Tap to try again, or type instead.",
      });
      return;
    }

    const delay = 150 * 2 ** Math.min(session.quickFailures + session.networkFailures, 3);
    this.set({ status: "starting" });
    this.restartTimer = this.env.setTimeout(() => {
      this.restartTimer = null;
      if (this.session === session && !session.finishing) this.spawn(session);
    }, delay);
  }

  /** Begin ending the session; the result is delivered once the recogniser has really stopped. */
  private finish(reason: EndReason) {
    const session = this.session;
    if (!session || session.finishing) return;
    session.finishing = reason;
    this.clearTimer("pauseTimer");
    this.clearTimer("idleTimer");
    this.clearTimer("restartTimer");
    if (!this.rec) {
      this.complete(session);
      return;
    }
    try {
      this.rec.stop(); // final results arrive before `end`
    } catch {
      // already stopping
    }
    this.graceTimer = this.env.setTimeout(() => {
      if (this.session === session) {
        this.detach();
        this.complete(session);
      }
    }, this.timings.stopGraceMs);
  }

  private complete(session: Session) {
    if (this.session !== session) return;
    const reason = session.finishing ?? "stopped";
    // Words still "interim" when the recogniser stopped are kept as final.
    if (session.interim) {
      if (session.mode === "dictation") this.callbacks.onTranscript?.(session.interim, false);
      session.finalText = joinWords(session.finalText, session.interim);
      session.interim = "";
    }
    const text = session.finalText.trim();
    this.session = null;
    this.clearTimers();
    this.detach();
    const noSpeech = reason === "idle" ? recognitionError("no-speech", session.lang) : null;
    this.set({ status: "idle", interim: "", transcript: "", error: noSpeech });
    if (reason === "utterance" && text) this.callbacks.onUtterance?.(text);
    this.callbacks.onSessionEnd?.(reason, text);
  }

  private fail(error: DictationError) {
    this.session = null;
    this.clearTimers();
    this.detach();
    this.set({ status: "idle", interim: "", transcript: "", error });
    if (error.message) this.callbacks.onError?.(error);
    this.callbacks.onSessionEnd?.("error", "");
  }

  private detachHandlers(rec: RecognitionLike) {
    rec.onstart = null;
    rec.onresult = null;
    rec.onerror = null;
    rec.onend = null;
  }

  private detach() {
    const rec = this.rec;
    this.rec = null;
    if (!rec) return;
    this.detachHandlers(rec);
    try {
      rec.abort();
    } catch {
      // already stopped
    }
  }

  private clearTimer(name: "pauseTimer" | "idleTimer" | "restartTimer" | "graceTimer") {
    if (this[name] !== null) this.env.clearTimeout(this[name]);
    this[name] = null;
  }

  private clearTimers() {
    this.clearTimer("pauseTimer");
    this.clearTimer("idleTimer");
    this.clearTimer("restartTimer");
    this.clearTimer("graceTimer");
  }
}

function joinWords(a: string, b: string): string {
  const left = a.trim();
  const right = b.trim();
  if (!left) return right;
  if (!right) return left;
  return `${left} ${right}`;
}
