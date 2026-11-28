"use client";
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { signIn } from "next-auth/react";
import { ComposeIcon, CalendarIcon, HangupIcon, XIcon, MenuIcon, SpeakerIcon, SpeakerOffIcon, StopIcon } from "./Icons";
import Mascot, { type MascotState } from "./Mascot";
import Composer, { type CaretInfo } from "./Composer";
import { attachmentMarker, readAttachment, rejectReason, toApi, type Attachment } from "@/lib/attachments";
import Chat from "./Chat";
import DaySheet from "./DaySheet";
import SettingsSheet from "./SettingsSheet";
import Sidebar from "./Sidebar";
import ContextPopover, { type ContextValue } from "./ContextPopover";
import Toast, { type ToastState } from "./Toast";
import { useDictation } from "@/hooks/useDictation";
import { useSpeech } from "@/hooks/useSpeech";
import { useSettings } from "@/lib/settings";
import { STRINGS } from "@/lib/strings";
import type { Msg } from "@/lib/types";
import { getConversation, saveConversation, deleteConversation, persistConversation, useConversations } from "@/lib/history";
import { listTasks, createTask, updateTask, toggleTask, deleteTask, restoreTask, useTasks, editTask, setReminder, reorderTasks, clearCompletedTasks, restoreTasks } from "@/lib/tasks";
import { planReminders, reminderText } from "@/lib/reminders";
import { notificationPermission, requestNotificationPermission, showSystemNotification } from "@/lib/notify";
import { resolveContext, formatLocalDate } from "@/lib/dateContext";
import { toSpeakable, extractCompleteSentences } from "@/lib/speechText";
import { languageName } from "@/lib/voice/languages";
import styles from "./Home.module.css";

type Phase = "home" | "dragging" | "opening" | "voice" | "ending";
const clamp = (n: number, a = 0, b = 1) => Math.min(b, Math.max(a, n));

/** How many earlier messages are sent to the model (the server caps at 100). */
const HISTORY_LIMIT = 40;
/** Rounds of "model calls a tool → we answer" before we stop, so a confused model can't loop forever. */
const MAX_TOOL_ROUNDS = 4;
/** Pause between the bot finishing speaking and the mic opening again, so the tail of its voice isn't heard. */
const RESUME_AFTER_SPEECH_MS = 350;

/** What voice mode is doing right now; drives the label and the mascot animation. */
type VoiceState = "off" | "starting" | "listening" | "thinking" | "speaking" | "idle" | "error";

/** Gap between the mascot and the top of the text box while it watches you type. */
const PERCH_GAP = 18;

const newId = (prefix: string) => prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

// ---- API types (see app/api/chat/route.ts) ----
type ToolCall = { name: string; args: Record<string, unknown>; id?: string; thoughtSignature?: string };
type ApiMessage = {
  role: "user" | "assistant";
  text?: string;
  images?: Array<{ base64: string; mimeType: string }>;
  files?: Array<{ name: string; mimeType: string; base64?: string; text?: string }>;
  functionCall?: ToolCall;
  functionResponse?: { name: string; response: Record<string, unknown>; id?: string };
};
type StreamEvent =
  | { type: "text"; text: string }
  | ({ type: "tool_call" } & ToolCall)
  | { type: "error"; message: string };

class StreamError extends Error {}

/** Reads an NDJSON response body, calling onEvent for every complete line. */
async function readEvents(body: ReadableStream<Uint8Array>, onEvent: (event: StreamEvent) => void) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const flushLine = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let event: StreamEvent;
    try {
      event = JSON.parse(trimmed) as StreamEvent;
    } catch {
      return; // not ours; ignore
    }
    onEvent(event);
  };
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    lines.forEach(flushLine);
  }
  buffer += decoder.decode();
  flushLine(buffer);
}

/** Pulls the `error` field out of a failed JSON response, or a short fallback. */
async function readError(response: Response): Promise<string> {
  const raw = await response.text();
  console.error("[chat] failed:", response.status, response.headers.get("content-type"), raw.slice(0, 500));
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && typeof (parsed as { error?: unknown }).error === "string") {
      return (parsed as { error: string }).error;
    }
  } catch {
    // not JSON
  }
  return raw.slice(0, 120) || `Request failed (${response.status})`;
}

/** Runs one of the model's tools against the local task list. */
function runTool(call: ToolCall): { result: Record<string, unknown>; created: boolean; completed?: boolean } {
  const args = call.args ?? {};
  if (call.name === "create_task") {
    const title = typeof args.title === "string" && args.title.trim() ? args.title : "New task";
    const time = typeof args.time === "string" ? args.time : undefined;
    return { result: { success: true, task: createTask({ title, time }) }, created: true };
  }
  if (call.name === "list_tasks") {
    return { result: { tasks: listTasks() }, created: false };
  }
  if (call.name === "complete_task") {
    const updated = typeof args.id === "string" ? updateTask(args.id, { status: "done" }) : null;
    return { result: updated ? { success: true, task: updated } : { success: false, error: "No task with that id." }, created: false, completed: !!updated };
  }
  return { result: { error: `Unknown tool: ${call.name}` }, created: false };
}

/** Earlier files are sent again with follow-up questions, within this budget (most recent first). */
const RESEND_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const RESEND_ATTACHMENT_MESSAGES = 2;

// Laptops and desktops get a docked sidebar; phones and tablets a slide-in drawer.
const WIDE_QUERY = "(min-width: 1024px)";
const subscribeWide = (onChange: () => void) => {
  const media = window.matchMedia(WIDE_QUERY);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
};
const isWideNow = () => window.matchMedia(WIDE_QUERY).matches;

// Greeting from the local clock. The server snapshot keeps hydration stable; the client value follows right after.
const subscribeNever = () => () => {};
const clientGreeting = () => {
  const h = new Date().getHours();
  return h >= 18 ? "Good evening" : h >= 12 ? "Good afternoon" : "Good morning";
};
const serverGreeting = () => "Good morning";

export default function Home() {
  const [text, setText] = useState("");
  const [phase, setPhase] = useState<Phase>("home");
  const [view, setView] = useState<"home" | "chat">("home");
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [sheet, setSheet] = useState(0);        // 0 closed .. 1 open (Day sheet)
  const [sheetDrag, setSheetDrag] = useState(false);
  const [p, setP] = useState(0); // 0 = home, 1 = voice mode. Drives everything through the --p CSS variable.
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [isStreaming, setIsStreaming] = useState(false);
  const [streamingMsgId, setStreamingMsgId] = useState<string | undefined>(undefined);
  const [contextOpen, setContextOpen] = useState(false);
  const [context, setContext] = useState<ContextValue>({ label: STRINGS.today, iso: "today" });
  const [toast, setToast] = useState<ToastState | null>(null);
  const [busy, setBusy] = useState(false);
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const tasks = useTasks();
  const conversations = useConversations();
  const greeting = useSyncExternalStore(subscribeNever, clientGreeting, serverGreeting);
  const inBrowser = useSyncExternalStore(subscribeNever, () => true, () => false);
  const settings = useSettings();
  const isWide = useSyncExternalStore(subscribeWide, isWideNow, () => false);
  const docked = isWide && !settings.sidebarCollapsed;
  /** Which button opened Settings (header or sidebar), so focus returns there. */
  const settingsOpener = useRef<HTMLButtonElement | null>(null);

  const root = useRef<HTMLElement>(null);
  /** The mascot's positioning element. Per-frame values (--lv mic level, --hop) are written here, not on the
   *  whole page, so each update only restyles the mascot instead of every element on screen. */
  const mascotRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const historyButton = useRef<HTMLButtonElement>(null);
  const contextButton = useRef<HTMLButtonElement>(null);
  const drag = useRef<{ y: number; moved: boolean } | null>(null);
  const sDrag = useRef<{ y: number; h: number; lastY: number; lastT: number; v: number } | null>(null);
  const timers = useRef<number[]>([]);
  const audioContextRef = useRef<AudioContext | null>(null);
  const audioStreamRef = useRef<MediaStream | null>(null);
  const animationFrameRef = useRef<number>(0);
  const chatAbortRef = useRef<AbortController | null>(null);
  /** Voice mode is open. A ref (set synchronously) because speech/recognition callbacks outlive renders. */
  const voiceOnRef = useRef(false);
  /** Current voice state, for the level animation loop (reads it without re-rendering). */
  const voiceStateRef = useRef<VoiceState>("off");
  /** Voice mode is paused on a notice (error, quiet, failed reply): only a tap starts listening again. */
  const voicePausedRef = useRef(false);
  /** The user interrupted or muted: don't read the rest of the current reply aloud. */
  const silencedRef = useRef(false);
  /** Message shown in voice mode when it is waiting for a tap (error, or nothing heard). */
  const [voiceNotice, setVoiceNotice] = useState<{ text: string; error: boolean } | null>(null);
  /** The last thing the user said in voice mode, shown while the assistant thinks. */
  const [voiceHeard, setVoiceHeard] = useState("");

  // Latest committed values, for async code (streams, timers, speech events) that outlives a render.
  const latest = useRef({ phase, msgs, settings, context, conversationId });
  useLayoutEffect(() => {
    latest.current = { phase, msgs, settings, context, conversationId };
  });

  const later = (fn: () => void, ms: number) => timers.current.push(window.setTimeout(fn, ms));
  const clearTimers = () => {
    timers.current.forEach(clearTimeout);
    timers.current = [];
  };
  const hop = () => {
    mascotRef.current?.style.setProperty("--hop", "1");
    window.setTimeout(() => mascotRef.current?.style.setProperty("--hop", "0"), 260);
  };
  /** Happy hop + sparkles on the mascot (a task was completed). */
  const [celebration, setCelebration] = useState(0);
  const [celebrating, setCelebrating] = useState(false);
  const celebrate = () => {
    setCelebration((n) => n + 1);
    setCelebrating(true);
    later(() => setCelebrating(false), 950);
  };
  const showToast = (message: string, extra?: Omit<ToastState, "message">) => setToast({ message, ...extra });
  const dismissToast = useCallback(() => setToast(null), []);

  const sheetOpen = sheet > 0.3;

  /* ---- voice: speech out (TTS), dictation in (STT) ---- */
  const speech = useSpeech({
    // The reply has been read out: listen again (voice mode), after a short pause.
    onIdle: () => later(() => resumeListening(), RESUME_AFTER_SPEECH_MS),
    onNoVoice: (lang) =>
      showToast(`No ${languageName(lang)} voice is installed in this browser, so replies won't be read aloud. Text replies still work.`),
  });

  const dictation = useDictation({
    onTranscript: (spoken, interim) => {
      // Voice mode shows the live transcript itself and sends via onUtterance; this is the composer mic.
      if (voiceOnRef.current || interim) return;
      setText((current) => `${current}${current && !current.endsWith(" ") ? " " : ""}${spoken.trim()}`);
    },
    onUtterance: (spoken) => {
      if (!voiceOnRef.current) return;
      setVoiceHeard(spoken);
      void sendMessage(spoken);
    },
    onSessionEnd: (reason, spoken) => {
      if (!voiceOnRef.current) {
        if (reason === "idle") showToast(STRINGS.noSpeech);
        return;
      }
      if (reason === "idle") pauseVoice(STRINGS.voiceIdle, false);
      else if (reason === "utterance" && !spoken) pauseVoice(STRINGS.voicePaused, false); // tapped before saying anything
    },
    onError: (error) => {
      if (voiceOnRef.current) pauseVoice(error.message, true);
      else showToast(error.message);
    },
  });

  /** Voice mode: stop and wait for a tap, showing why. */
  function pauseVoice(text: string, error: boolean) {
    voicePausedRef.current = true;
    setVoiceNotice({ text, error });
  }

  /**
   * Voice mode: open the mic for the next utterance, unless a reply is still streaming or being spoken
   * (listening while the bot talks would transcribe its own voice). Safe to call repeatedly:
   * the dictation controller ignores start() while a session is running.
   */
  function resumeListening(options: { fromTap?: boolean } = {}) {
    if (!voiceOnRef.current) return;
    if (voicePausedRef.current && !options.fromTap) return;
    if (chatAbortRef.current || speech.isBusy()) return;
    voicePausedRef.current = false;
    setVoiceNotice(null);
    void dictation.start(latest.current.settings.voiceLanguage, "conversation");
  }

  /** Stop reading the reply aloud (tap, Stop or Mute). In voice mode, listen again right away. */
  function interruptSpeech() {
    silencedRef.current = true;
    speech.cancel();
    if (voiceOnRef.current && !chatAbortRef.current) resumeListening({ fromTap: true });
  }

  /* ---- autosave the active conversation (debounced, skipped while streaming) ---- */
  useEffect(() => {
    if (isStreaming || !conversationId) return;
    const timer = setTimeout(() => persistConversation(conversationId, msgs), 300);
    return () => clearTimeout(timer);
  }, [msgs, conversationId, isStreaming]);

  /* ---- task reminders: fire due ones, then sleep until the next (re-checked when the tab wakes) ---- */
  const fireReminder = useEffectEvent((title: string, body: string, tag: string) => {
    showToast(`⏰ ${title}: ${body}`);
    if (notificationPermission() === "granted") void showSystemNotification(title, { body, tag });
  });
  useEffect(() => {
    let timer: number | undefined;
    const check = () => {
      const now = Date.now();
      const { due, stale, waitMs } = planReminders(listTasks(), now);
      for (const task of stale) updateTask(task.id, { remindedAt: now });
      for (const task of due) {
        updateTask(task.id, { remindedAt: now });
        const { title, body } = reminderText(task, now);
        fireReminder(title, body, task.id);
      }
      if (waitMs !== null) timer = window.setTimeout(check, waitMs + 250);
    };
    check();
    // Background tabs throttle timers; check again as soon as Puddle is visible.
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      window.clearTimeout(timer);
      check();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [tasks]);

  /* ---- send a message and stream the reply, running any tools the model asks for ---- */
  async function sendMessage(
    messageText: string,
    options: { fromComposer?: boolean; attachments?: Attachment[]; baseMsgs?: Msg[]; context?: ContextValue } = {}
  ) {
    const { fromComposer = false, baseMsgs } = options;
    const files = options.attachments ?? [];
    if (chatAbortRef.current) return;
    dictation.cancel(); // drop late dictation results so they can't refill the composer
    silencedRef.current = false;

    const { settings: currentSettings, conversationId: currentId } = latest.current;
    const msgContext = options.context ?? latest.current.context;
    const activeId = currentId ?? newId("c_");
    if (!currentId) setConversationId(activeId);
    if (fromComposer) setText("");
    setView("chat"); // voice turns are shown in the chat too

    const prior = baseMsgs ?? latest.current.msgs;
    // A Retry replaces the old turn; if the new attempt fails, the conversation is put back as it was.
    const snapshot = baseMsgs ? latest.current.msgs : null;
    // Earlier turns. Files from the most recent messages that had them are sent again (within a size budget),
    // so follow-up questions about a document or picture still work; older ones become a short placeholder.
    const recent = prior
      .filter((m) => (m.role === "user" || m.role === "reply") && (typeof m.text === "string" || m.attachments?.length || m.attachmentMeta?.length) && !m.leaving)
      .slice(-HISTORY_LIMIT);
    let budget = RESEND_ATTACHMENT_BYTES - files.reduce((sum, a) => sum + a.size, 0);
    let resendSlots = RESEND_ATTACHMENT_MESSAGES;
    const resend = new Set<string>();
    for (let i = recent.length - 1; i >= 0 && resendSlots > 0; i--) {
      const size = recent[i].attachments?.reduce((sum, a) => sum + a.size, 0) ?? 0;
      if (!size) continue;
      resendSlots -= 1;
      if (size <= budget) {
        budget -= size;
        resend.add(recent[i].id);
      }
    }
    const history: ApiMessage[] = recent.map((m) => {
      if (m.role === "reply") return { role: "assistant", text: m.text ?? "" };
      if (resend.has(m.id)) return { role: "user", text: m.text || "(see attached)", ...toApi(m.attachments!) };
      const meta = m.attachments?.map((a) => ({ name: a.name, kind: a.kind })) ?? m.attachmentMeta ?? [];
      const marker = meta.length ? attachmentMarker(meta) : "";
      return { role: "user", text: [m.text, marker].filter(Boolean).join(" ") };
    });

    const id = Math.random().toString(36).slice(2, 7);
    const replyId = "r" + id;
    const typingId = "t" + id;
    const controller = new AbortController();
    chatAbortRef.current = controller;
    setIsStreaming(true);
    setStreamingMsgId(replyId);

    const userMsg: Msg = {
      id: "u" + id,
      role: "user",
      text: messageText || (files.length > 0 ? undefined : ""),
      fromComposer,
      context: msgContext,
      ...(files.length ? { attachments: files } : {}),
    };
    const typingMsg: Msg = { id: typingId, role: "typing" };
    if (baseMsgs) setMsgs([...baseMsgs, userMsg, typingMsg]);
    else setMsgs((current) => [...current, userMsg, typingMsg]);
    // Save right away, so a new chat shows up in the history sidebar as soon as it starts.
    persistConversation(activeId, [...prior, userMsg]);

    let replyText = "";
    let taskAdded = false;
    const removeTyping = () => setMsgs((current) => current.filter((m) => m.id !== typingId));
    /** Never leave a silent gap: show what went wrong inline, with "Try again". */
    const showFailure = (message: string) => {
      if (snapshot && !replyText) {
        setMsgs(snapshot);
        showToast(message);
        return;
      }
      setMsgs((current) => [...current.filter((m) => m.id !== typingId), { id: "e" + id, role: "error", text: message }]);
      // Voice mode: say what went wrong and wait for a tap, instead of reopening the mic into the same failure.
      if (voiceOnRef.current) pauseVoice(message, true);
    };
    const showReply = () =>
      setMsgs((current) => {
        const extra = taskAdded ? { taskConfirmation: "Added to My day" } : {};
        if (current.some((m) => m.id === replyId)) {
          return current.map((m) => (m.id === replyId ? { ...m, text: replyText, ...extra } : m));
        }
        return [...current.filter((m) => m.id !== typingId), { id: replyId, role: "reply", text: replyText, ...extra }];
      });

    // Speak finished sentences as they stream in, then whatever is left at the end.
    // Mute, Stop and a tap on the mascot take effect mid-reply (checked on every sentence).
    const lang = currentSettings.voiceLanguage;
    let spokenUpTo = 0;
    const speakNew = (final: boolean) => {
      if (!speech.supported || !latest.current.settings.speakReplies || silencedRef.current) return;
      if (chatAbortRef.current !== controller) return;
      const plain = toSpeakable(replyText);
      if (final) {
        speech.speak(plain.slice(spokenUpTo), lang);
        spokenUpTo = plain.length;
        return;
      }
      const { sentences, nextIndex } = extractCompleteSentences(plain, spokenUpTo);
      sentences.forEach((sentence) => speech.speak(sentence, lang));
      spokenUpTo = nextIndex;
    };

    const turn: ApiMessage[] = [
      ...history,
      {
        role: "user",
        text: messageText || (files.length ? "Please look at the attached file(s)." : ""),
        ...toApi(files),
      },
    ];
    const common = {
      context: msgContext,
      resolvedContext: resolveContext(msgContext),
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      date: new Date().toISOString(),
      persona: currentSettings.persona,
      customInstructions: currentSettings.customInstructions,
    };

    try {
      for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
        const response = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ messages: turn, ...common }),
          signal: controller.signal,
        });
        if (!response.ok) {
          const message = await readError(response);
          if (response.status === 401) {
            showFailure(STRINGS.signInRequired);
            // signIn() with no provider opens /signin, which offers Google and/or guest mode.
            showToast(STRINGS.signInRequired, { actionLabel: STRINGS.signIn, onAction: () => void signIn() });
          } else {
            showFailure(message);
          }
          return;
        }
        if (!response.body) throw new StreamError("The assistant returned an empty response.");

        const calls: ToolCall[] = [];
        const before = replyText;
        let roundText = "";
        await readEvents(response.body, (event) => {
          if (chatAbortRef.current !== controller) return;
          if (event.type === "text") {
            roundText += event.text;
            replyText = before ? `${before}\n\n${roundText}` : roundText;
            showReply();
            speakNew(false);
          } else if (event.type === "tool_call") {
            calls.push({ name: event.name, args: event.args ?? {}, id: event.id, thoughtSignature: event.thoughtSignature });
          } else if (event.type === "error") {
            throw new StreamError(event.message);
          }
        });
        if (calls.length === 0 || chatAbortRef.current !== controller) break;

        // Answer every call (the model can ask for several at once), then let it continue.
        const results = calls.map((call) => {
          const { result, created, completed } = runTool(call);
          if (created) taskAdded = true;
          if (completed) celebrate();
          return result;
        });
        if (taskAdded && replyText) showReply();
        calls.forEach((call, i) =>
          turn.push({ role: "assistant", ...(i === 0 && roundText ? { text: roundText } : {}), functionCall: call })
        );
        calls.forEach((call, i) =>
          turn.push({ role: "user", functionResponse: { name: call.name, response: results[i], ...(call.id ? { id: call.id } : {}) } })
        );
      }

      speakNew(true);
      if (!replyText && chatAbortRef.current === controller) {
        if (taskAdded) {
          replyText = "Done. It's in My day.";
          showReply();
        } else {
          showFailure(STRINGS.emptyReply);
        }
      }
    } catch (error) {
      if (controller.signal.aborted) {
        removeTyping(); // stopped by the user: keep whatever text already arrived
      } else {
        showFailure(error instanceof StreamError ? error.message : STRINGS.unreachable);
      }
    } finally {
      const mine = chatAbortRef.current === controller;
      if (mine) chatAbortRef.current = null;
      // Don't clobber the state of a newer request that started after this one was stopped.
      if (mine || chatAbortRef.current === null) {
        setIsStreaming(false);
        setStreamingMsgId(undefined);
      }
      if (mine) resumeListening();
    }
  }

  /* ---- stop streaming (keep partial text) ---- */
  function stopStreaming() {
    silencedRef.current = true; // also stop reading the partial reply aloud
    speech.cancel();
    chatAbortRef.current?.abort();
    chatAbortRef.current = null;
    setIsStreaming(false);
    setStreamingMsgId(undefined);
  }

  /* ---- retry: resend the user message before this reply, with the history that came before it ---- */
  function regenerate(replyId: string) {
    if (chatAbortRef.current || busy) return;
    const replyIndex = msgs.findIndex((m) => m.id === replyId);
    let userIndex = -1;
    for (let i = replyIndex - 1; i >= 0; i--) {
      if (msgs[i].role === "user") {
        userIndex = i;
        break;
      }
    }
    if (userIndex < 0) return;
    const userMsg = msgs[userIndex];
    const again = userMsg.attachments ?? [];
    if (!userMsg.text && again.length === 0) return;
    void sendMessage(userMsg.text ?? "", { attachments: again, baseMsgs: msgs.slice(0, userIndex), context: userMsg.context });
  }

  /* ---- edit the last user message and ask again ---- */
  function editAndResend(messageId: string, text: string) {
    if (chatAbortRef.current || busy) return;
    const index = msgs.findIndex((m) => m.id === messageId);
    if (index < 0) return;
    const original = msgs[index];
    // Everything from this message on is replaced; if the resend fails, sendMessage restores it.
    void sendMessage(text, { attachments: original.attachments ?? [], baseMsgs: msgs.slice(0, index), context: original.context });
  }

  /* ---- sending a message from the composer ---- */
  function send() {
    if (phase !== "home" || busy || settingsOpen || sheetOpen || historyOpen || chatAbortRef.current) return;
    const spoken = dictation.interim ? `${text && !text.endsWith(" ") ? " " : ""}${dictation.interim}` : "";
    const t = `${text}${spoken}`.trim();
    if (!t && attachments.length === 0) return;
    const sending = attachments;
    setAttachments([]);
    void sendMessage(t, { fromComposer: true, attachments: sending });
  }

  /** Files picked, dropped or pasted: check each, read the good ones, explain the rest. */
  async function addFiles(list: File[]) {
    const accepted: File[] = [];
    let current = attachments;
    for (const file of list) {
      const reason = rejectReason(file, current);
      if (reason) {
        showToast(reason);
        continue;
      }
      accepted.push(file);
      current = [...current, { id: "pending", name: file.name, size: file.size, kind: "text", mimeType: "" }];
    }
    if (!accepted.length) return;
    try {
      const read = await Promise.all(accepted.map(readAttachment));
      setAttachments((existing) => [...existing, ...read]);
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Couldn't read that file.");
    }
  }

  /* ---- new chat / clear ---- */
  function newChat(options: { skipSave?: boolean; force?: boolean } = {}) {
    if (phase !== "home" || busy || (!options.force && (settingsOpen || historyOpen))) return;
    speech.cancel();
    dictation.cancel();
    chatAbortRef.current?.abort();
    chatAbortRef.current = null;
    setIsStreaming(false);
    setStreamingMsgId(undefined);
    setContextOpen(false);
    setAttachments([]);
    clearTimers();

    if (conversationId && !options.skipSave) persistConversation(conversationId, msgs);

    if (msgs.length === 0 && view === "home") {
      setText("");
      setConversationId(null);
      requestAnimationFrame(() => inputRef.current?.focus());
      hop();
      return;
    }
    setBusy(true);
    setMsgs((current) => current.map((message) => ({ ...message, leaving: true })));
    later(() => {
      setMsgs([]);
      setConversationId(null);
      setView("home");
      setText("");
      setBusy(false);
      later(() => inputRef.current?.focus(), 40);
      hop();
    }, 250);
  }



  function openConversation(id: string) {
    if (phase !== "home" || busy) return;
    speech.cancel();
    dictation.cancel();
    chatAbortRef.current?.abort();
    chatAbortRef.current = null;
    setIsStreaming(false);
    setStreamingMsgId(undefined);
    clearTimers();

    if (conversationId && conversationId !== id) persistConversation(conversationId, msgs);

    const target = getConversation(id);
    if (!target) return;
    setConversationId(target.id);
    setMsgs(target.messages);
    setView("chat");
    setText("");
    setAttachments([]);
    setHistoryOpen(false);
  }

  function handleDeleteConversation(id: string) {
    const removed = deleteConversation(id);
    if (!removed) return;
    if (conversationId === id) {
      setConversationId(null);
      setMsgs([]);
      setView("home");
      setText("");
    }
    showToast("Conversation deleted", { actionLabel: STRINGS.undo, onAction: () => saveConversation(removed) });
  }

  /* ---- My day tasks ---- */
  /** "HH:mm" on the selected day (Today / Tomorrow / a picked date) → local ISO date-time. */
  const onSelectedDay = (hhmm: string) => `${resolveContext(context).start}T${hhmm}:00`;

  function handleAddTask(title: string, hhmm?: string, remind?: boolean) {
    const res = resolveContext(context);
    const todayStr = formatLocalDate(new Date());
    const defaultTime = res.start !== todayStr ? `${res.start}T09:00:00` : undefined;
    const task = createTask({ title, time: hhmm ? onSelectedDay(hhmm) : defaultTime, remind });
    if (remind) void handleReminder(task.id, true, task);
  }

  function handleEditTask(id: string, changes: { title: string; time: string | null }) {
    const current = listTasks().find((t) => t.id === id);
    if (!current) return;
    // Keep the task's own date when only the time changes.
    const date = current.time ? current.time.slice(0, 10) : resolveContext(context).start;
    editTask(id, { title: changes.title, time: changes.time ? `${date}T${changes.time}:00` : null });
  }

  /** Bell button. Asks for notification permission on the first use (inside the tap). */
  async function handleReminder(id: string, on: boolean, task = listTasks().find((t) => t.id === id)) {
    if (!task) return;
    if (!on) {
      setReminder(id, false);
      return;
    }
    setReminder(id, true);
    const permission = await requestNotificationPermission();
    if (permission === "unsupported") showToast("This browser can't show notifications. You'll get a reminder here while Puddle is open.");
    else if (permission === "denied") showToast("Notifications are blocked for this site, so the reminder will only show here while Puddle is open.");
    else showToast(`Reminder set for ${new Date(task.time!).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.`);
  }

  function handleClearCompleted(ids: string[]) {
    const removed = clearCompletedTasks(ids);
    if (removed.length) {
      showToast(`Cleared ${removed.length} completed ${removed.length === 1 ? "task" : "tasks"}`, {
        actionLabel: STRINGS.undo,
        onAction: () => restoreTasks(removed),
      });
    }
  }

  function handleDeleteTask(id: string) {
    const removed = deleteTask(id);
    if (removed) showToast(`Deleted "${removed.title.slice(0, 30)}"`, { actionLabel: STRINGS.undo, onAction: () => restoreTask(removed) });
  }

  /* ---- Day sheet ---- */
  const openSheet = () => setSheet(1);
  const closeSheet = () => setSheet(0);
  const grab = {
    onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => {
      e.currentTarget.setPointerCapture(e.pointerId);
      sDrag.current = { y: e.clientY, h: (root.current?.clientHeight ?? 800) * 0.6, lastY: e.clientY, lastT: e.timeStamp, v: 0 };
      setSheetDrag(true);
    },
    onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => {
      const d = sDrag.current;
      if (!d) return;
      // Velocity (px/ms, + = downwards), smoothed, so a quick flick decides like a native sheet.
      const dt = Math.max(1, e.timeStamp - d.lastT);
      d.v = d.v * 0.6 + ((e.clientY - d.lastY) / dt) * 0.4;
      d.lastY = e.clientY;
      d.lastT = e.timeStamp;
      setSheet(clamp(1 - (e.clientY - d.y) / d.h));
    },
    onPointerUp: () => {
      const d = sDrag.current;
      if (!d) return;
      sDrag.current = null;
      setSheetDrag(false);
      if (d.v > 0.45) setSheet(0); // flicked down
      else if (d.v < -0.45) setSheet(1); // flicked up
      else setSheet(sheet > 0.7 ? 1 : 0);
    },
    onPointerCancel: () => {
      if (!sDrag.current) return;
      sDrag.current = null;
      setSheetDrag(false);
      setSheet(sheet > 0.5 ? 1 : 0);
    },
  };


  /* ---- microphone level for the voice blob ---- */
  const stopAudio = useCallback(() => {
    if (animationFrameRef.current) cancelAnimationFrame(animationFrameRef.current);
    animationFrameRef.current = 0;
    audioStreamRef.current?.getTracks().forEach((track) => track.stop());
    audioStreamRef.current = null;
    if (audioContextRef.current && audioContextRef.current.state !== "closed") {
      void audioContextRef.current.close();
    }
    audioContextRef.current = null;
  }, []);

  useEffect(() => () => {
    timers.current.forEach(clearTimeout);
    chatAbortRef.current?.abort();
    stopAudio();
  }, [stopAudio]);

  /* ---- the little mascot watches you type: it comes down and sits above the text box (new chat and chat) ---- */
  const caretFrame = useRef(0);
  const watchTyping = (caret: CaretInfo | null) => {
    cancelAnimationFrame(caretFrame.current);
    caretFrame.current = requestAnimationFrame(() => {
      const el = mascotRef.current;
      const layer = el?.offsetParent as HTMLElement | null;
      if (!el || !layer) return;
      const reduced =
        document.documentElement.dataset.motion === "off" || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const active = !!caret && phase === "home";
      if (!active) {
        el.style.setProperty("--peek", "0");
        el.style.setProperty("--lookX", "0");
        el.style.setProperty("--lookY", "0");
        return;
      }
      // Rest position = the layout position (the element is centred on its left/top by translate(-50%, -50%)).
      const origin = layer.getBoundingClientRect();
      const restX = origin.left + el.offsetLeft;
      const restY = origin.top + el.offsetTop;
      const half = (el.getBoundingClientRect().height || 30) / 2;
      // Sit above the text box with a small gap (PERCH_GAP px between its bottom and the box), above the caret.
      const targetX = Math.min(Math.max(caret.x, caret.cardLeft + 28), caret.cardRight - 28);
      const peek = caret.hasText && !reduced;
      el.style.setProperty("--peekX", String(Math.round(targetX - restX)));
      el.style.setProperty("--peekY", String(Math.round(caret.cardTop - half - PERCH_GAP - restY)));
      el.style.setProperty("--peek", peek ? "1" : "0");
      // Eyes: down at the text, and towards the caret.
      const mascotX = peek ? targetX : restX;
      el.style.setProperty("--lookX", String(Math.max(-1, Math.min(1, (caret.x - mascotX) / 40)).toFixed(2)));
      el.style.setProperty("--lookY", "1");
    });
  };
  // Voice mode, dragging or switching between home and chat: back to its spot (the next key press brings it down again).
  useEffect(() => {
    watchTyping(null);
  }, [view, phase]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Writes the mic level (0..1) for the listening animation. Rounded, and skipped when unchanged, to keep style work tiny. */
  const setLevel = (value: number) => {
    const el = mascotRef.current;
    if (!el) return;
    const level = document.documentElement.dataset.motion === "off" ? 0 : Math.round(Math.min(1, Math.max(0, value)) * 50) / 50;
    if (el.dataset.lv === String(level)) return;
    el.dataset.lv = String(level);
    el.style.setProperty("--lv", String(level));
  };

  /** Level while listening: the real mic level when available, otherwise a gentle made-up one. Other states animate in CSS. */
  const levelFor = (micLevel: number | null) =>
    voiceStateRef.current === "listening" ? micLevel ?? 0.3 + Math.sin(performance.now() / 420) * 0.12 : 0;

  /** Level animation without a real microphone level (touch devices, or the mic is unavailable). */
  const animateFakeLevel = () => {
    if (animationFrameRef.current) cancelAnimationFrame(animationFrameRef.current);
    const tick = () => {
      setLevel(levelFor(null));
      animationFrameRef.current = requestAnimationFrame(tick);
    };
    tick();
  };

  async function startVoiceAudio() {
    stopAudio();
    // Phones and tablets often can't share the microphone between getUserMedia (the level meter)
    // and SpeechRecognition; recognition matters more, so use the visual fallback there.
    const touchDevice = window.matchMedia("(pointer: coarse)").matches;
    if (touchDevice || !navigator.mediaDevices?.getUserMedia) {
      animateFakeLevel();
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      audioStreamRef.current = stream;
      const audioContext = new AudioContext();
      audioContextRef.current = audioContext;
      const source = audioContext.createMediaStreamSource(stream);
      const analyser = audioContext.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.82;
      source.connect(analyser);
      const samples = new Uint8Array(analyser.fftSize);
      let smoothed = 0;
      const tick = () => {
        analyser.getByteTimeDomainData(samples);
        let sum = 0;
        for (const sample of samples) {
          const centered = (sample - 128) / 128;
          sum += centered * centered;
        }
        const rms = Math.sqrt(sum / samples.length);
        smoothed = smoothed * 0.82 + rms * 0.18;
        setLevel(levelFor(smoothed * 4));
        animationFrameRef.current = requestAnimationFrame(tick);
      };
      tick();
    } catch {
      // Permission problems are reported by dictation itself; this only affects the animation.
      animateFakeLevel();
    }
  }

  /* ---- voice mode ---- */
  function close() {
    voiceOnRef.current = false;
    voicePausedRef.current = false;
    speech.cancel();
    dictation.cancel();
    chatAbortRef.current?.abort();
    chatAbortRef.current = null;
    setIsStreaming(false);
    setStreamingMsgId(undefined);
    setVoiceNotice(null);
    setVoiceHeard("");
    stopAudio();
    setLevel(0);
    setPhase("ending");
    setP(0);
    later(() => {
      setPhase("home");
      requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }));
    }, 800);
  }

  /** `fromDrag`: called from the pull-down gesture, while the phase is still "dragging". */
  function openVoice(options: { fromDrag?: boolean } = {}) {
    const ready = phase === "home" || (options.fromDrag && phase === "dragging");
    const resetDrag = () => {
      if (!options.fromDrag) return;
      setPhase("home");
      setP(0);
    };
    if (busy || !ready || settingsOpen || historyOpen || sheetOpen) {
      resetDrag();
      return;
    }
    // No speech recognition (Firefox, some iOS versions): explain, and fall back to typing.
    if (!dictation.supported) {
      resetDrag();
      showToast(STRINGS.voiceModeUnsupported);
      inputRef.current?.focus();
      return;
    }
    speech.cancel();
    speech.unlock(); // inside the tap: lets iOS Safari speak the replies later
    dictation.cancel();
    silencedRef.current = false;
    voicePausedRef.current = false;
    setVoiceNotice(null);
    setVoiceHeard("");
    setPhase("opening");
    setP(1);
    later(() => {
      voiceOnRef.current = true;
      setPhase("voice");
      requestAnimationFrame(() => mascotRef.current?.focus({ preventScroll: true }));
      if (latest.current.settings.speakReplies && !speech.supported) showToast(STRINGS.speechUnsupported);
      // Ask for the microphone explicitly first, so a denial is explained instead of failing silently.
      void dictation.requestPermission().then((error) => {
        if (!voiceOnRef.current) return;
        if (error) {
          pauseVoice(error.message, true);
          animateFakeLevel();
          return;
        }
        void startVoiceAudio();
        resumeListening();
      });
    }, 900); // ^ ^ eyes -> pill eyes, text turns dark
  }

  /** Tap on the mascot in voice mode: interrupt speech, finish the utterance now, or try listening again. */
  function onVoiceTap() {
    if (speech.speaking || speech.isBusy()) {
      interruptSpeech();
    } else if (dictation.active) {
      // "I'm done talking": send what was heard now. With nothing heard yet this pauses (see onSessionEnd).
      dictation.stop();
    } else if (chatAbortRef.current) {
      stopStreaming();
      resumeListening({ fromTap: true });
    } else {
      dictation.clearError();
      resumeListening({ fromTap: true });
    }
  }

  function toggleMute() {
    const muting = settings.speakReplies;
    settings.setSettings({ speakReplies: !muting });
    if (muting) interruptSpeech();
  }

  const onEscape = useEffectEvent(() => {
    if (speech.isBusy()) interruptSpeech();
    if (phase === "voice" || phase === "opening") close();
    else if (dictation.active) dictation.stop();
    if (contextOpen) setContextOpen(false);
    else if (sheetOpen && !settingsOpen && !historyOpen) {
      closeSheet(); // My day
      [...(root.current?.querySelectorAll<HTMLButtonElement>("[data-my-day-chip]") ?? [])]
        .find((chip) => chip.offsetParent !== null)
        ?.focus({ preventScroll: true });
    }
  });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // skip Esc already handled by a field (edit box, rename, search, dropdown); see useSheetDialog
      if (event.key === "Escape" && !event.defaultPrevented) onEscape();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  /* ---- pull-down gesture on the little mascot ---- */
  const onDown = (e: React.PointerEvent) => {
    if (phase !== "home") return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { y: e.clientY, moved: false };
    setPhase("dragging");
  };
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dy = e.clientY - d.y;
    if (dy > 6) d.moved = true;
    const range = Math.min((root.current?.clientHeight ?? 700) * 0.26, 220);
    setP(clamp(dy / range));
  };
  const onUp = () => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    if (!d.moved || p > 0.45) {
      openVoice({ fromDrag: true }); // a plain tap also opens voice mode
    } else {
      setPhase("home");
      setP(0);
    }
  };

  const onMascotClick = () => {
    if (phase === "voice") onVoiceTap();
  };

  const voiceState: VoiceState =
    phase !== "voice" ? "off"
    : speech.speaking ? "speaking"
    : dictation.status === "listening" ? "listening"
    : dictation.status !== "idle" ? "starting"
    : isStreaming ? "thinking"
    : voiceNotice ? (voiceNotice.error ? "error" : "idle")
    : "starting"; // between turns (e.g. the short pause after speaking)

  useLayoutEffect(() => {
    voiceStateRef.current = voiceState;
  });

  const voiceLabel =
    voiceState === "speaking" ? "Speaking…"
    : voiceState === "listening" ? (dictation.transcript || dictation.interim ? "Listening…" : "I'm listening.")
    : voiceState === "thinking" ? "Thinking…"
    : voiceState === "starting" ? (dictation.status === "requesting" ? "Waiting for microphone permission…" : "One moment…")
    : voiceState === "idle" || voiceState === "error" ? voiceNotice?.text ?? ""
    : "I'm listening.";
  const liveTranscript =
    voiceState === "listening" ? `${dictation.transcript}${dictation.transcript && dictation.interim ? " " : ""}${dictation.interim}`
    : voiceState === "thinking" ? voiceHeard
    : "";
  const voiceHint =
    voiceState === "listening" ? "Pause when you're done, or tap me to send."
    : voiceState === "speaking" ? "Tap me to interrupt."
    : voiceState === "idle" ? "Tap me to talk."
    : voiceState === "error" ? "Tap me to try again."
    : "";

  const chatTitle =
    conversations.find((c) => c.id === conversationId)?.title ||
    msgs.find((m) => m.role === "user")?.text?.slice(0, 40) ||
    STRINGS.newChat;
  // "Today · Fri, 28 Nov" / "This weekend · 29 – 30 Nov" for the My day header. Browser only: the page is
  // prerendered at build time, where reading the current date isn't allowed (and would be stale anyway).
  const dayLabel = !inBrowser ? "" : (() => {
    const range = resolveContext(context);
    const fmt = (iso: string, withWeekday: boolean) =>
      new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, withWeekday ? { weekday: "short", day: "numeric", month: "short" } : { day: "numeric", month: "short" });
    return range.start === range.end ? `${context.label} · ${fmt(range.start, true)}` : `${context.label} · ${fmt(range.start, false)} – ${fmt(range.end, false)}`;
  })();
  const replyStarted = !!streamingMsgId && msgs.some((m) => m.id === streamingMsgId);
  const mascotState: MascotState =
    celebrating ? "celebrate"
    : phase === "voice"
      ? voiceState === "listening" || voiceState === "thinking" || voiceState === "speaking" ? voiceState : "idle"
    : speech.speaking ? "speaking"
    : isStreaming && !replyStarted ? "thinking"
    : dictation.active ? "listening"
    : "idle";
  const happy =
    (phase === "dragging" && p > 0.35) || phase === "opening" || mascotState === "listening" || mascotState === "celebrate";
  const inVoice = phase === "opening" || phase === "voice";
  const locked = phase !== "home" && phase !== "dragging";

  const visibleTasks = tasks.filter((item) => {
    const range = resolveContext(context);
    if (item.time) {
      const itemDate = new Date(item.time);
      if (!isNaN(itemDate.getTime())) {
        const itemDateStr = formatLocalDate(itemDate);
        return itemDateStr >= range.start && itemDateStr <= range.end;
      }
    }
    const todayStr = formatLocalDate(new Date());
    if (todayStr >= range.start && todayStr <= range.end) return true;
    const createdDateStr = formatLocalDate(new Date(item.createdAt));
    return createdDateStr >= range.start && createdDateStr <= range.end;
  });

  const sidebarProps = {
    activeId: conversationId,
    onSelectConversation: openConversation,
    onDeleteConversation: handleDeleteConversation,
    onNewChat: () => {
      setHistoryOpen(false);
      newChat({ force: true });
    },
    onOpenSettings: (opener: HTMLButtonElement) => {
      setHistoryOpen(false);
      settingsOpener.current = isWide ? opener : historyButton.current;
      setSettingsOpen(true);
    },
    returnFocusRef: historyButton,
    inert: locked,
  };

  return (
    <div className={styles.shell}>
    {isWide && (
      <Sidebar
        mode={docked ? "docked" : "rail"}
        {...sidebarProps}
        onClose={() => settings.setSettings({ sidebarCollapsed: true })}
        onExpand={() => settings.setSettings({ sidebarCollapsed: false })}
      />
    )}
    {!isWide && historyOpen && <Sidebar mode="drawer" {...sidebarProps} onClose={() => setHistoryOpen(false)} />}
    <section
      // drop files anywhere on the screen to attach them (the text box handles its own drops)
      onDragOver={(e) => {
        if (phase === "home" && [...e.dataTransfer.types].includes("Files")) e.preventDefault();
      }}
      onDrop={(e) => {
        if (e.defaultPrevented || phase !== "home" || !e.dataTransfer.files.length) return;
        e.preventDefault();
        void addFiles([...e.dataTransfer.files]);
      }}
      ref={root}
      className={`${styles.home} ${phase === "dragging" || sheetDrag ? styles.dragging : ""}`}
      data-voice-state={voiceState}
      style={{ ["--p" as string]: p, ["--cx" as string]: view === "chat" ? 1 : 0, ["--cy" as string]: view === "chat" ? 1 : 0, ["--s" as string]: sheet, ["--tx" as string]: view === "chat" && text.trim() ? 1 : 0 }}
    >
      <div className={styles.column}>
      <header className={`${styles.top} ${styles.fade} ${locked ? styles.noTouch : ""}`} inert={locked}>
        <div className={styles.navLeft}>
          {/* phones/tablets: ☰ opens the chat-history drawer (Settings lives at its bottom, like the sidebar) */}
          <button
            ref={historyButton}
            className={`${styles.round} ${styles.plain} ${styles.fadeSl}`}
            aria-label="Chat history"
            hidden={isWide /* laptops/desktops: the sidebar (or its icon rail) is always there */}
            onClick={() => {
              if (locked || sheetOpen || settingsOpen) return;
              setHistoryOpen(true);
            }}
          >
            <MenuIcon />
          </button>
        </div>
        <div className={`${styles.topCenter} ${styles.goChat}`}>
          <div className={styles.pull}>
            <div className={styles.slot} data-splash-target /> {/* the real mascot floats above this spot */}
            <span>Pull me down</span>
          </div>
        </div>
        {/* in a chat: its title, like a document header */}
        <p className={styles.chatTitle} aria-hidden={view !== "chat"}>{view === "chat" ? chatTitle : ""}</p>
        <button
          className={`${styles.round} ${styles.plain}`}
          aria-label={sheetOpen ? STRINGS.close : STRINGS.newChat}
          // laptops/desktops: New chat is in the sidebar; this button stays for closing My day (it turns into an X)
          hidden={isWide && !sheetOpen}
          disabled={phase === "opening" || phase === "voice" || phase === "ending"}
          onClick={sheetOpen ? closeSheet : () => newChat()}
        >
          <span className={styles.swapA}><ComposeIcon /></span>
          <span className={styles.swapB}><XIcon /></span>
        </button>
      </header>

      {/* behind voice mode: hidden and out of the Tab order */}
      <div className={`${styles.body} ${styles.dim}`} inert={locked}>
      <div
        className={`${styles.center} ${styles.goChat} ${locked || view === "chat" ? styles.noTouch : ""}`}
        // Faded out behind the chat: also keep it out of Tab order and the accessibility tree.
        inert={view === "chat"}
      >
        <h1>{greeting}.</h1>
        <p>How can I help?</p>
        <div className={styles.chips}>
          <button className={styles.chip} onClick={openSheet} data-my-day-chip><CalendarIcon width={17} height={17} />My day</button>
        </div>
      </div>
      <div className={`${styles.chatWrap} ${view === "chat" && !sheetOpen ? "" : styles.noTouch}`}>
        <Chat
          messages={msgs}
          onRegenerate={regenerate}
          onStop={stopStreaming}
          onEditResend={editAndResend}
          streamingId={streamingMsgId}
        />
      </div>
      </div>

      <div className={`${styles.fadeS} ${styles.dock} ${locked || sheetOpen ? styles.noTouch : ""}`} inert={locked}>
        <Composer
          value={text}
          onChange={setText}
          onSend={send}
          onStop={stopStreaming}
          streaming={isStreaming}
          onCaret={watchTyping}
          inputRef={inputRef}
          onMic={() => {
            if (phase !== "home" || busy || sheetOpen || settingsOpen || historyOpen) return;
            if (!dictation.supported) {
              showToast(STRINGS.dictationUnsupported);
              inputRef.current?.focus();
              return;
            }
            if (dictation.active) {
              dictation.stop();
              return;
            }
            if (speech.isBusy()) interruptSpeech(); // don't transcribe the bot's own voice
            void dictation.start(settings.voiceLanguage, "dictation");
          }}
          micListening={dictation.active}
          speaking={phase === "home" && speech.speaking}
          onStopSpeaking={interruptSpeech}
          micSupported={dictation.supported}
          contextLabel={context.label}
          contextOpen={contextOpen}
          onContextToggle={() => !locked && setContextOpen((open) => !open)}
          contextButtonRef={contextButton}
          interim={dictation.interim}
          attachments={attachments}
          onAddFiles={(files) => void addFiles(files)}
          onRemoveAttachment={(id) => setAttachments((list) => list.filter((a) => a.id !== id))}
        />
        {/* tablets/desktops: in a new chat the box sits mid-screen with suggestions underneath */}
        <div className={styles.chipsBelow} inert={view === "chat"}>
          <button className={styles.chip} onClick={openSheet} data-my-day-chip><CalendarIcon width={17} height={17} />My day</button>
        </div>
      </div>

      {contextOpen && (
        <ContextPopover
          value={context}
          anchorRef={contextButton}
          onClose={() => setContextOpen(false)}
          onSelect={(next) => {
            setContext(next);
            setContextOpen(false);
            hop();
          }}
        />
      )}

      <Toast toast={toast} onDismiss={dismissToast} />
      {settingsOpen && (
        <SettingsSheet
          onClose={() => setSettingsOpen(false)}
          returnFocusRef={settingsOpener}
        />
      )}

      <DaySheet
        grab={grab}
        interactive={sheetOpen}
        items={visibleTasks}
        onToggle={(id) => {
          if (toggleTask(id)?.status === "done") celebrate();
        }}
        onDelete={handleDeleteTask}
        onAdd={handleAddTask}
        onEdit={handleEditTask}
        onReminder={(id, on) => void handleReminder(id, on)}
        onReorder={reorderTasks}
        onClearCompleted={handleClearCompleted}
        dayLabel={dayLabel}
      />

      {/* ---- voice layer ---- */}
      <div className={styles.mascotLayer}>
        <div
          className={`${styles.mascotPos} ${(phase === "opening" || phase === "ending" || sheetOpen) ? styles.noTouch : ""}`}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
          onClick={onMascotClick}
          // The mascot is the way into voice conversation (tap or pull it down; Enter/Space from the keyboard),
          // and in voice mode it's the main control.
          role="button"
          tabIndex={phase === "home" || phase === "voice" ? 0 : -1}
          title={phase === "home" ? "Talk to Puddle" : undefined}
          onKeyDown={(e) => {
            if (e.key !== "Enter" && e.key !== " ") return;
            e.preventDefault();
            if (phase === "voice") onVoiceTap();
            else if (phase === "home") openVoice();
          }}
          aria-label={
            phase !== "voice" ? "Talk to Puddle (voice mode)"
            : voiceState === "speaking" ? "Stop speaking and listen"
            : voiceState === "listening" ? "Send what I said"
            : voiceState === "thinking" ? "Cancel the reply"
            : "Start listening"
          }
          ref={mascotRef}
        >
          <Mascot size={170} mood={happy ? "happy" : "idle"} state={mascotState} celebrateKey={celebration} morph={inVoice} />
        </div>
      </div>

      <div className={`${styles.voice} ${locked ? "" : styles.noTouch}`}>
        <div className={`${styles.listening} ${phase === "voice" ? styles.live : ""}`} aria-live="polite">
          <p className={styles.voiceLabel}>{voiceLabel}</p>
          {liveTranscript && <p className={styles.transcript}>{liveTranscript}</p>}
          {voiceHint && <p className={styles.voiceHint}>{voiceHint}</p>}
        </div>
        <div className={styles.end}>
          <div className={styles.voiceControls}>
            <button
              className={styles.voiceSide}
              onClick={toggleMute}
              aria-pressed={!settings.speakReplies}
              aria-label={settings.speakReplies ? "Mute spoken replies" : "Unmute spoken replies"}
              title={settings.speakReplies ? "Mute spoken replies" : "Unmute spoken replies"}
            >
              {settings.speakReplies ? <SpeakerIcon /> : <SpeakerOffIcon />}
            </button>
            <button className={styles.endBtn} onClick={close} aria-label="End voice mode"><HangupIcon /></button>
            <button
              className={styles.voiceSide}
              onClick={interruptSpeech}
              disabled={voiceState !== "speaking"}
              aria-label="Stop speaking"
              title="Stop speaking"
            >
              <StopIcon width={15} height={15} />
            </button>
          </div>
          <span>End</span>
        </div>
      </div>
      </div>
    </section>
    </div>
  );
}
