"use client";

import { useEffect, useState } from "react";
import { signIn } from "next-auth/react";
import Mascot from "./Mascot";
import { GoogleIcon } from "./Icons";
import { APP_NAME } from "@/lib/config";
import styles from "./SignInView.module.css";

type SetupStatus = { google: boolean; guest: boolean; missing?: string[] };

export default function SignInView() {
  const [loading, setLoading] = useState<"google" | "guest" | null>(null);
  const [status, setStatus] = useState<SetupStatus | null>(null);
  const [statusError, setStatusError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/setup-status", { cache: "no-store" })
      .then((res) => (res.ok ? (res.json() as Promise<SetupStatus>) : Promise.reject(new Error(String(res.status)))))
      .then((data) => !cancelled && setStatus(data))
      .catch(() => !cancelled && setStatusError(true));
    return () => {
      cancelled = true;
    };
  }, []);

  const handleSignIn = async (provider: "google" | "guest") => {
    setLoading(provider);
    try {
      await signIn(provider, { callbackUrl: "/" });
    } catch {
      setLoading(null);
    }
  };

  const nothingConfigured = status && !status.google && !status.guest;

  return (
    <main className={styles.container}>
      <div className={styles.card}>
        <div className={styles.mascotWrap}>
          <Mascot size={130} mood={loading ? "happy" : "idle"} />
        </div>
        <h1 className={styles.title}>Welcome to {APP_NAME}</h1>
        <p className={styles.subtitle}>
          Your thoughtful personal AI companion.{" "}
          {status?.google ? "Sign in with your Google account to get started." : "Sign in to get started."}
        </p>

        {/* Loading which sign-in methods exist: a shimmering placeholder instead of a button that may not apply. */}
        {!status && !statusError && (
          <div className={styles.skeletons} aria-busy="true" aria-label="Loading sign-in options">
            <div className={`skeleton ${styles.skeletonButton}`} />
          </div>
        )}

        {status?.google && (
          <button
            type="button"
            className={styles.googleButton}
            onClick={() => handleSignIn("google")}
            disabled={!!loading}
            aria-label="Sign in with Google"
          >
            <GoogleIcon width={20} height={20} />
            <span>{loading === "google" ? "Connecting to Google…" : "Sign in with Google"}</span>
          </button>
        )}

        {status?.guest && (
          <button
            type="button"
            className={`${styles.googleButton} ${styles.guestButton}`}
            onClick={() => handleSignIn("guest")}
            disabled={!!loading}
          >
            <span>{loading === "guest" ? "Starting…" : "Continue as guest"}</span>
          </button>
        )}

        {status?.guest && (
          <p className={styles.notice} role="note">
            Guest mode is on for local testing. Chats and tasks stay in this browser.
          </p>
        )}

        {nothingConfigured && (
          <p className={`${styles.notice} ${styles.warning}`} role="alert">
            No sign-in method is set up. Add AUTH_GOOGLE_ID and AUTH_GOOGLE_SECRET to your environment, or set
            AUTH_GUEST_MODE=true, then restart the server.
          </p>
        )}

        {statusError && (
          <p className={`${styles.notice} ${styles.warning}`} role="alert">
            Couldn&apos;t reach the server. Check that it&apos;s running, then reload this page.
          </p>
        )}

        {!!status?.missing?.length && (
          <div className={`${styles.notice} ${styles.warning}`} role="note">
            <strong>Development setup:</strong> missing {status.missing.join(", ")}. See .env.example.
          </div>
        )}

        <p className={styles.footerNote}>
          {status?.google ? <>Protected by Google OAuth &middot; Auth.js</> : <>Auth.js</>}
        </p>
      </div>
    </main>
  );
}
