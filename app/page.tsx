"use client";
import { useEffect, useState } from "react";
import Splash from "@/components/Splash";
import Home from "@/components/Home";

export default function Page() {
  const [splashDone, setSplashDone] = useState(false);
  const [run, setRun] = useState(0); // bump to replay everything from the splash

  // Development-only shortcut: press R (not while typing or on a control) to replay from the splash.
  // It remounts Home, which throws away the current chat, so it must never ship to users.
  useEffect(() => {
    if (process.env.NODE_ENV !== "development") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "r" || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.repeat) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || t.closest("input, textarea, select, button, [role='button'], [role='dialog']"))) return;
      setSplashDone(false);
      setRun((n) => n + 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <main className="app" key={run}>
      <Home />
      {!splashDone && <Splash onDone={() => setSplashDone(true)} />}
    </main>
  );
}
