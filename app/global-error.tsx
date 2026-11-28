"use client"; // Error boundaries must be Client Components

import { useEffect } from "react";

/** Last-resort fallback when the root layout itself fails. It replaces <html>, so it can't rely on globals.css. */
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          minHeight: "100vh",
          display: "grid",
          placeItems: "center",
          fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
          background: "#f2f2ef",
          color: "#111",
          textAlign: "center",
          padding: 24,
        }}
      >
        <div style={{ maxWidth: 360 }}>
          <h1 style={{ fontSize: 22 }}>Something went wrong</h1>
          <p style={{ color: "#55554f", lineHeight: 1.5 }}>Puddle couldn&apos;t start. Please try again.</p>
          <button
            onClick={() => retry()}
            style={{ marginTop: 12, padding: "10px 18px", borderRadius: 999, border: 0, background: "#463ac5", color: "#fff", fontWeight: 600, cursor: "pointer" }}
          >
            Try again
          </button>
        </div>
      </body>
    </html>
  );
}
