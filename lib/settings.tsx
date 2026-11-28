"use client";

import { createContext, useContext, useEffect, useMemo, useSyncExternalStore, type ReactNode } from "react";
import { createLocalStore } from "./localStore";
import { DEFAULT_VOICE_LANGUAGE, isVoiceLanguage, type VoiceLanguage } from "./voice/languages";

export type { VoiceLanguage } from "./voice/languages";

export type Appearance = "light" | "dark" | "system";
export type Persona = "friendly" | "concise" | "formal" | "custom";

export type Settings = {
  appearance: Appearance;
  voiceLanguage: VoiceLanguage;
  speakReplies: boolean;
  persona: Persona;
  customInstructions: string;
  /** Laptops/desktops: the chat history sidebar is hidden. */
  sidebarCollapsed: boolean;
};

const DEFAULT_SETTINGS: Settings = {
  appearance: "system",
  voiceLanguage: DEFAULT_VOICE_LANGUAGE,
  speakReplies: true,
  persona: "friendly",
  customInstructions: "",
  sidebarCollapsed: false,
};

// Same key the inline theme script in app/layout.tsx reads.
const store = createLocalStore<Settings>(
  "puddle-settings",
  (raw) => {
    const merged: Settings = { ...DEFAULT_SETTINGS, ...(raw && typeof raw === "object" ? (raw as Partial<Settings>) : {}) };
    // A language removed from the list (or a corrupted value) falls back to the default.
    if (!isVoiceLanguage(merged.voiceLanguage)) merged.voiceLanguage = DEFAULT_VOICE_LANGUAGE;
    return merged;
  },
  DEFAULT_SETTINGS
);

type SettingsContextValue = Settings & { setSettings: (patch: Partial<Settings>) => void };
const SettingsContext = createContext<SettingsContextValue | null>(null);

const setSettings = (patch: Partial<Settings>) => store.write({ ...store.read(), ...patch });

export function SettingsProvider({ children }: { children: ReactNode }) {
  // Reads localStorage on the client without a setState-in-effect, and without a hydration mismatch.
  const settings = useSyncExternalStore(store.subscribe, store.read, store.serverSnapshot);

  // Mirror settings onto <html>. The OS "reduce motion" preference wins at display time,
  // but it is never written back into the stored settings.
  useEffect(() => {
    const root = document.documentElement;
    const dark = window.matchMedia("(prefers-color-scheme: dark)");
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
    const apply = () => {
      root.dataset.theme = settings.appearance === "system" ? (dark.matches ? "dark" : "light") : settings.appearance;
      root.dataset.motion = reduce.matches ? "off" : "full"; // follows the system "reduce motion" setting
    };
    apply();
    dark.addEventListener("change", apply);
    reduce.addEventListener("change", apply);
    return () => {
      dark.removeEventListener("change", apply);
      reduce.removeEventListener("change", apply);
    };
  }, [settings.appearance]);

  const value = useMemo(() => ({ ...settings, setSettings }), [settings]);
  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}

export function useSettings() {
  const value = useContext(SettingsContext);
  if (!value) throw new Error("useSettings must be used within SettingsProvider");
  return value;
}
