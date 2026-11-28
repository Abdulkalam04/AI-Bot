"use client";

import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from "react";
import {
  DictationController,
  type DictationCallbacks,
  type DictationMode,
  type DictationState,
  type RecognitionConstructor,
} from "@/lib/voice/dictationController";

export type { DictationError, DictationMode, EndReason } from "@/lib/voice/dictationController";

declare global {
  interface Window {
    SpeechRecognition?: RecognitionConstructor;
    webkitSpeechRecognition?: RecognitionConstructor;
  }
}

const IDLE: DictationState = { status: "idle", transcript: "", interim: "", error: null };
const subscribeNever = () => () => {};
const recognitionSupported = () => !!(window.SpeechRecognition || window.webkitSpeechRecognition);

// Once the user has allowed the microphone on this page, don't open (and close) it again before every session.
let microphoneGranted = false;

async function requestMicrophone(): Promise<void> {
  if (microphoneGranted) return;
  if (!navigator.mediaDevices?.getUserMedia) {
    throw Object.assign(new Error("navigator.mediaDevices is unavailable"), { name: "NotSupportedError" });
  }
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  stream.getTracks().forEach((track) => track.stop());
  microphoneGranted = true;
  // If the user revokes access later from the site settings, ask again next time.
  navigator.permissions
    ?.query({ name: "microphone" as PermissionName })
    .then((status) => {
      status.onchange = () => {
        if (status.state !== "granted") microphoneGranted = false;
      };
    })
    .catch(() => {
      // Permissions API not available for "microphone" (Firefox, Safari): fine
    });
}

function createController() {
  if (typeof window === "undefined") return null;
  return new DictationController({
    Recognition: window.SpeechRecognition ?? window.webkitSpeechRecognition ?? null,
    requestMicrophone,
    setTimeout: (fn, ms) => window.setTimeout(fn, ms),
    clearTimeout: (id) => window.clearTimeout(id as number),
    now: () => performance.now(),
  });
}

/**
 * Speech-to-text. All the session logic (restarts, errors, end-of-speech) lives in
 * lib/voice/dictationController.ts; this hook only connects it to React.
 */
export function useDictation(callbacks: DictationCallbacks) {
  const [controller] = useState(createController);
  const supported = useSyncExternalStore(subscribeNever, recognitionSupported, () => false);
  const state = useSyncExternalStore(
    controller?.subscribe ?? subscribeNever,
    controller?.getState ?? (() => IDLE),
    () => IDLE
  );

  // Always call the latest callbacks, even from a session started in an older render.
  useLayoutEffect(() => {
    controller?.setCallbacks({
      ...callbacks,
      onError: (error) => {
        if (error.code === "not-allowed") microphoneGranted = false;
        callbacks.onError?.(error);
      },
    });
  });

  useEffect(() => () => controller?.cancel(), [controller]);

  return {
    supported,
    status: state.status,
    /** A session is running (asking for the mic, starting or listening). */
    active: state.status !== "idle",
    listening: state.status === "listening",
    transcript: state.transcript,
    interim: state.interim,
    error: state.error,
    start: (lang: string, mode: DictationMode) => controller?.start(lang, mode) ?? Promise.resolve(false),
    stop: () => controller?.stop(),
    cancel: () => controller?.cancel(),
    clearError: () => controller?.clearError(),
    requestPermission: () => controller?.requestPermission() ?? Promise.resolve(null),
  };
}
