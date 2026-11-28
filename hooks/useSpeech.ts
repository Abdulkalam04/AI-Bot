"use client";

import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from "react";
import {
  SpeechController,
  pickVoice,
  type SpeechCallbacks,
  type SpeechState,
  type SynthLike,
  type UtteranceLike,
} from "@/lib/voice/speechController";

const IDLE: SpeechState = { speaking: false, voicesReady: false };
const subscribeNever = () => () => {};
const synthesisSupported = () => "speechSynthesis" in window && typeof SpeechSynthesisUtterance !== "undefined";

function onVoicesChanged(listener: () => void) {
  window.speechSynthesis.addEventListener("voiceschanged", listener);
  return () => window.speechSynthesis.removeEventListener("voiceschanged", listener);
}

function createController() {
  if (typeof window === "undefined") return null;
  const supported = synthesisSupported();
  const ua = navigator.userAgent;
  return new SpeechController({
    synth: supported ? (window.speechSynthesis as unknown as SynthLike) : null,
    createUtterance: (text) => new SpeechSynthesisUtterance(text) as unknown as UtteranceLike,
    onVoicesChanged,
    setTimeout: (fn, ms) => window.setTimeout(fn, ms),
    clearTimeout: (id) => window.clearTimeout(id as number),
    setInterval: (fn, ms) => window.setInterval(fn, ms),
    clearInterval: (id) => window.clearInterval(id as number),
    now: () => performance.now(),
    // Desktop Chrome/Edge stop online voices after ~15 s; pause/resume misbehaves on Android, so not there.
    needsKeepAlive: /Chrome\//.test(ua) && !/Android|Mobile/.test(ua),
  });
}

/** Text-to-speech queue. See lib/voice/speechController.ts for the details. */
export function useSpeech(callbacks: SpeechCallbacks = {}) {
  const [controller] = useState(createController);
  const supported = useSyncExternalStore(subscribeNever, synthesisSupported, () => false);
  const state = useSyncExternalStore(
    controller?.subscribe ?? subscribeNever,
    controller?.getState ?? (() => IDLE),
    () => IDLE
  );

  useLayoutEffect(() => {
    controller?.setCallbacks(callbacks);
  });

  useEffect(() => () => controller?.dispose(), [controller]);

  return {
    supported,
    speaking: state.speaking,
    voicesReady: state.voicesReady,
    speak: (text: string, lang: string) => controller?.speak(text, lang),
    cancel: () => controller?.cancel(),
    /** Call inside a user gesture: lets iOS Safari speak later replies. */
    unlock: () => controller?.unlock(),
    /** True while anything is queued or playing. Safe to call from async code. */
    isBusy: () => controller?.isBusy() ?? false,
  };
}

/**
 * For Settings: whether this browser can listen in `lang`, and which voice will read replies.
 * voice: undefined = still loading, null = no voice for that language.
 */
export function useVoiceInfo(lang: string) {
  const recognition = useSyncExternalStore(
    subscribeNever,
    () => !!(window.SpeechRecognition || window.webkitSpeechRecognition),
    () => false
  );
  const synthesis = useSyncExternalStore(subscribeNever, synthesisSupported, () => false);
  const voiceKey = useSyncExternalStore(
    (listener) => (synthesisSupported() ? onVoicesChanged(listener) : () => {}),
    () => {
      if (!synthesisSupported()) return "unsupported";
      const voices = window.speechSynthesis.getVoices();
      if (!voices.length) return "loading";
      const voice = pickVoice(voices, lang);
      return voice ? `${voice.name}\u0000${voice.lang}` : "none";
    },
    () => "loading"
  );
  const [voiceName, voiceLang] = voiceKey.includes("\u0000") ? voiceKey.split("\u0000") : [null, null];
  return {
    recognitionSupported: recognition,
    synthesisSupported: synthesis,
    voiceStatus: voiceKey === "unsupported" || voiceKey === "loading" || voiceKey === "none" ? voiceKey : ("ready" as const),
    voiceName,
    voiceLang,
  };
}
