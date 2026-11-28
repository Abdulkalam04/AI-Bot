"use client";

import { useEffect, useEffectEvent, useRef, useState, type CSSProperties, type RefObject } from "react";
import styles from "./SettingsSheet.module.css";
import { APP_NAME } from "@/lib/config";
import { STRINGS } from "@/lib/strings";
import { useSettings, type Appearance, type VoiceLanguage, type Persona } from "@/lib/settings";
import { useSession, signOut } from "next-auth/react";
import { clearAll as clearHistory } from "@/lib/history";
import { clearAllTasks } from "@/lib/tasks";
import { XIcon, LogOutIcon } from "./Icons";
import { useVoiceInfo } from "@/hooks/useSpeech";
import { VOICE_LANGUAGES, languageName } from "@/lib/voice/languages";
import { promptInstall, useInstallState } from "@/lib/install";

/** "Install Puddle" (Chrome/Edge/Android), an iPhone hint, or "Installed". Hidden when the browser can't install. */
function InstallRow() {
  const state = useInstallState();
  if (state === "unavailable") return null;
  return (
    <section className={styles.row}>
      <span className={styles.label}>App</span>
      {state === "available" ? (
        <button type="button" className={styles.clearButton} onClick={() => void promptInstall()}>
          Install {APP_NAME}
        </button>
      ) : state === "ios" ? (
        <span className={styles.installHint}>Share → Add to Home Screen</span>
      ) : (
        <span className={styles.installHint}>Installed</span>
      )}
    </section>
  );
}
import { useSheetDialog } from "./useSheetDialog";
import { useBottomSheet } from "./useBottomSheet";

type Props = {
  onClose: () => void;
  returnFocusRef: RefObject<HTMLButtonElement | null>;
};

const languageOptions: { value: VoiceLanguage; label: string }[] = VOICE_LANGUAGES.map((lang) => ({ ...lang }));

/** Tells the user whether this browser can listen and speak in the chosen language. */
function VoiceSupportNote({ lang }: { lang: VoiceLanguage }) {
  const info = useVoiceInfo(lang);
  const name = languageName(lang);
  // Only speak up when something won't work; otherwise the row is enough.
  const problems = [
    !info.recognitionSupported && "Speech input isn't supported in this browser (try Chrome or Edge); you can still type.",
    !info.synthesisSupported && "Spoken replies aren't supported in this browser.",
    info.synthesisSupported && info.voiceStatus === "none" && `No ${name} voice is installed, so replies won't be read aloud in ${name}.`,
  ].filter(Boolean);
  if (!problems.length) return null;
  return (
    <p className={styles.voiceNote} aria-live="polite">
      {problems.join(" ")}
    </p>
  );
}

const personaOptions: { value: Persona; label: string }[] = [
  { value: "friendly", label: "Friendly" },
  { value: "concise", label: "Concise" },
  { value: "formal", label: "Formal" },
  { value: "custom", label: "Custom" },
];

/** Signing out wipes this browser's chats, tasks and offline cache so the next person can't see them. */
async function signOutAndClear() {
  clearHistory();
  clearAllTasks();
  try {
    if ("caches" in window) {
      const names = await caches.keys();
      await Promise.all(names.map((name) => caches.delete(name)));
    }
  } catch {
    // Cache API unavailable: nothing to clear
  }
  await signOut({ callbackUrl: "/signin" });
}

/** Render only while open, so the confirm and dropdown state start fresh each time. */
export default function SettingsSheet({ onClose, returnFocusRef }: Props) {
  const settings = useSettings();
  const { data: session } = useSession();
  const closeRef = useRef<HTMLButtonElement>(null);
  const [openDropdown, setOpenDropdown] = useState<string | null>(null);
  const { sheetRef, backdropRef, closing, requestClose, onAnimationEnd, dragHandlers } = useBottomSheet(onClose);
  useSheetDialog({ panelRef: sheetRef, initialFocusRef: closeRef, returnFocusRef, onClose: requestClose });


  const setAppearance = (appearance: Appearance) => settings.setSettings({ appearance });
  const setSpeakReplies = (speakReplies: boolean) => settings.setSettings({ speakReplies });
  const setPersona = (persona: Persona) => settings.setSettings({ persona });
  const setCustomInstructions = (customInstructions: string) =>
    settings.setSettings({ customInstructions: customInstructions.slice(0, 500) });

  const CUSTOM_MAX = 500;

  return (
    <div className={styles.layer} role="presentation" data-closing={closing || undefined}>
      <button ref={backdropRef} className={styles.backdrop} aria-label="Close settings" onClick={requestClose} />
      <div ref={sheetRef} onAnimationEnd={onAnimationEnd} className={styles.sheet} role="dialog" aria-modal="true" aria-label={STRINGS.settings}>
        {/* drag the handle or header down to close */}
        <div className={styles.grabArea} {...dragHandlers}>
          <div className={styles.handle} aria-hidden="true" />
        <header className={styles.header}>
          <h2>{STRINGS.settings}</h2>
          <button ref={closeRef} className={styles.close} aria-label={STRINGS.close} onClick={requestClose}><XIcon /></button>
        </header>
        </div>

        <div className={styles.rows}>
          <section className={styles.row}>
            <span className={styles.label}>{STRINGS.appearance}</span>
            <Segmented
              label={STRINGS.appearance}
              value={settings.appearance}
              options={[
                { value: "light", label: "Light" },
                { value: "dark", label: "Dark" },
                { value: "system", label: "System" },
              ]}
              onChange={(value) => setAppearance(value as Appearance)}
            />
          </section>

          <section className={styles.row}>
            <span className={styles.label}>{STRINGS.speakReplies}</span>
            <Segmented
              label={STRINGS.speakReplies}
              value={settings.speakReplies ? "on" : "off"}
              options={[
                { value: "on", label: "On" },
                { value: "off", label: "Off" },
              ]}
              onChange={(value) => setSpeakReplies(value === "on")}
            />
          </section>

          <SelectRow
            id="voice-language-list"
            label={STRINGS.voiceLanguage}
            value={settings.voiceLanguage}
            options={languageOptions}
            onChange={(val) => settings.setSettings({ voiceLanguage: val })}
            isOpen={openDropdown === "voice-language-list"}
            onToggle={() => setOpenDropdown((cur) => (cur === "voice-language-list" ? null : "voice-language-list"))}
            onClose={() => setOpenDropdown(null)}
          />
          <VoiceSupportNote lang={settings.voiceLanguage} />

          <SelectRow
            id="persona-list"
            label="Personality"
            value={settings.persona}
            options={personaOptions}
            onChange={(val) => setPersona(val)}
            isOpen={openDropdown === "persona-list"}
            onToggle={() => setOpenDropdown((cur) => (cur === "persona-list" ? null : "persona-list"))}
            onClose={() => setOpenDropdown(null)}
          />

          {settings.persona === "custom" && (
            <section className={styles.customRow}>
              <label className={styles.customLabel} htmlFor="custom-instructions">
                Custom instructions
                <span className={`${styles.customCount} ${(settings.customInstructions?.length ?? 0) >= CUSTOM_MAX ? styles.customCountMax : ""}`}>
                  {settings.customInstructions?.length ?? 0}/{CUSTOM_MAX}
                </span>
              </label>
              <textarea
                id="custom-instructions"
                className={styles.customTextarea}
                value={settings.customInstructions ?? ""}
                onChange={(e) => setCustomInstructions(e.target.value)}
                placeholder="Tell the assistant how you'd like it to behave…"
                rows={4}
                maxLength={CUSTOM_MAX}
              />
            </section>
          )}

          <InstallRow />

          {session?.user && (
            <section className={styles.accountRow}>
              <div className={styles.accountInfo}>
                <span className={styles.accountLabel}>{STRINGS.account}</span>
                <span className={styles.accountEmail} title={session.user.email ?? session.user.name ?? ""}>
                  {/* Guests have a name but no email; Google users have both. */}
                  {[session.user.name, session.user.email ? `(${session.user.email})` : ""].filter(Boolean).join(" ") || "Signed in"}
                </span>
              </div>
              <button
                type="button"
                className={styles.signOutButton}
                onClick={() => void signOutAndClear()}
                aria-label={STRINGS.signOut}
              >
                <LogOutIcon width={14} height={14} />
                <span>{STRINGS.signOut}</span>
              </button>
            </section>
          )}
        </div>

      </div>
    </div>
  );
}

/** Radio group with the standard keyboard pattern: one Tab stop, arrow keys move the selection. */
function Segmented({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
}) {
  const selected = options.findIndex((option) => option.value === value);
  const groupRef = useRef<HTMLDivElement>(null);
  const onKeyDown = (event: React.KeyboardEvent) => {
    const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const next = (Math.max(0, selected) + step + options.length) % options.length;
    onChange(options[next].value);
    groupRef.current?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[next]?.focus();
  };
  return (
    <div
      ref={groupRef}
      className={styles.segmented}
      role="radiogroup"
      aria-label={label}
      onKeyDown={onKeyDown}
      style={{ "--selected": selected, "--count": options.length } as CSSProperties}
    >
      <span className={styles.pill} />
      {options.map((option, i) => (
        <button
          key={option.value}
          role="radio"
          aria-checked={value === option.value}
          tabIndex={i === Math.max(0, selected) ? 0 : -1}
          className={value === option.value ? styles.active : ""}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

type SelectOption<T extends string = string> = {
  value: T;
  label: string;
};

type SelectRowProps<T extends string = string> = {
  id: string;
  label: string;
  value: T;
  options: SelectOption<T>[];
  onChange: (value: T) => void;
  isOpen: boolean;
  onToggle: () => void;
  onClose: () => void;
};

function SelectRow<T extends string>({
  id,
  label,
  value,
  options,
  onChange,
  isOpen,
  onToggle,
  onClose,
}: SelectRowProps<T>) {
  const controlRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [openUpward, setOpenUpward] = useState(false);

  const closeMenu = useEffectEvent(() => onClose());
  useEffect(() => {
    if (!isOpen) return;
    const onOutside = (event: PointerEvent) => {
      if (!controlRef.current?.contains(event.target as Node)) closeMenu();
    };
    document.addEventListener("pointerdown", onOutside);
    return () => document.removeEventListener("pointerdown", onOutside);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || !controlRef.current) return;
    const rect = controlRef.current.getBoundingClientRect();
    const sheetEl = controlRef.current.closest<HTMLElement>(`.${styles.sheet}`);
    const sheetRect = sheetEl ? sheetEl.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
    const spaceBelow = sheetRect.bottom - rect.bottom;
    const spaceAbove = rect.top - sheetRect.top;
    const estimatedHeight = options.length * 44 + 16;
    if (spaceBelow < estimatedHeight && spaceAbove >= spaceBelow) {
      setOpenUpward(true);
    } else {
      setOpenUpward(false);
    }
  }, [isOpen, options.length]);

  const selectedOption = options.find((opt) => opt.value === value);

  return (
    <section className={`${styles.row} ${styles.languageRow}`}>
      <span className={styles.label}>{label}</span>
      <div ref={controlRef} className={styles.languageControl}>
        <button
          ref={buttonRef}
          type="button"
          className={styles.languageButton}
          role="combobox"
          aria-label={`${label}: ${selectedOption?.label ?? value}`}
          aria-haspopup="listbox"
          aria-expanded={isOpen}
          aria-controls={id}
          onClick={onToggle}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              if (!isOpen) {
                onToggle();
              }
            }
            if (event.key === "Escape" && isOpen) {
              event.preventDefault();
              onClose();
            }
          }}
        >
          <span>{selectedOption?.label ?? value}</span>
          <span className={`${styles.chevron} ${isOpen ? styles.chevronOpen : ""}`} aria-hidden="true" />
        </button>
        {isOpen && (
          <div
            id={id}
            className={`${styles.languageMenu} ${openUpward ? styles.menuUpward : ""}`}
            role="listbox"
            aria-label={label}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                onClose();
                buttonRef.current?.focus();
              }
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                event.stopPropagation();
                const direction = event.key === "ArrowDown" ? 1 : -1;
                const buttons = event.currentTarget.querySelectorAll<HTMLButtonElement>("button");
                const current = Array.from(buttons).indexOf(document.activeElement as HTMLButtonElement);
                const next = (current + direction + buttons.length) % buttons.length;
                buttons[next]?.focus();
              }
            }}
          >
            {options.map((option) => (
              <button
                key={option.value}
                type="button"
                role="option"
                aria-selected={value === option.value}
                className={`${styles.languageOption} ${value === option.value ? styles.languageSelected : ""}`}
                onClick={() => {
                  onChange(option.value);
                  onClose();
                  buttonRef.current?.focus();
                }}
              >
                {option.label}
              </button>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
