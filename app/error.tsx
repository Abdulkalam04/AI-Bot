"use client"; // Error boundaries must be Client Components

import { useEffect } from "react";

/** Shown instead of a blank page if anything below the root layout throws while rendering. */
export default function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <main
      style={{
        minHeight: "100dvh",
        display: "grid",
        placeItems: "center",
        padding: 24,
        background: "var(--bg)",
        color: "var(--ink)",
        textAlign: "center",
      }}
    >
      <div style={{ maxWidth: 360, display: "grid", gap: 12 }}>
        <h1 style={{ fontSize: 22, fontWeight: 650 }}>Something went wrong</h1>
        <p style={{ color: "var(--ink-2)", fontSize: 14.5, lineHeight: 1.5 }}>
          Puddle hit an unexpected problem. Your saved chats and tasks are safe in this browser.
        </p>
        <div style={{ display: "flex", gap: 8, justifyContent: "center", marginTop: 8 }}>
          <button
            onClick={() => retry()}
            style={{ padding: "10px 18px", borderRadius: 999, border: 0, background: "var(--indigo)", color: "#fff", fontWeight: 600, cursor: "pointer" }}
          >
            Try again
          </button>
          <button
            onClick={() => window.location.reload()}
            style={{ padding: "10px 18px", borderRadius: 999, border: "1px solid var(--hair)", background: "var(--surface)", color: "var(--ink)", cursor: "pointer" }}
          >
            Reload
          </button>
        </div>
      </div>
    </main>
  );
}
