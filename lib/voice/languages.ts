/** Voice languages offered in Settings. Used for speech recognition (STT) and spoken replies (TTS). */
export const VOICE_LANGUAGES = [
  { value: "en-US", label: "English (US)" },
  { value: "en-IN", label: "English (India)" },
  { value: "hi-IN", label: "Hindi" },
  { value: "kn-IN", label: "Kannada" },
  { value: "es-ES", label: "Spanish" },
  { value: "fr-FR", label: "French" },
  { value: "de-DE", label: "German" },
] as const;

export type VoiceLanguage = (typeof VOICE_LANGUAGES)[number]["value"];

export const DEFAULT_VOICE_LANGUAGE: VoiceLanguage = "en-US";

export function isVoiceLanguage(value: unknown): value is VoiceLanguage {
  return VOICE_LANGUAGES.some((lang) => lang.value === value);
}

/** "hi-IN" → "Hindi". Unknown codes come back unchanged. */
export function languageName(code: string): string {
  return VOICE_LANGUAGES.find((lang) => lang.value === code)?.label ?? code;
}

/** "en_US" / "EN-us" → "en-us", for comparing BCP-47 tags from different browsers. */
export function normalizeLang(code: string): string {
  return code.trim().replace(/_/g, "-").toLowerCase();
}

export function baseLang(code: string): string {
  return normalizeLang(code).split("-")[0];
}
