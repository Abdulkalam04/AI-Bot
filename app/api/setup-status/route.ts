import { connection, NextResponse } from "next/server";
import { googleConfigured, guestModeEnabled, usingTemporarySecret } from "@/auth";

/**
 * Which sign-in methods are available, read at request time (not baked in at build).
 * In development it also lists missing configuration so the sign-in page can show setup hints.
 * Values only, never secrets.
 */
export async function GET() {
  await connection();
  const dev = process.env.NODE_ENV === "development";
  return NextResponse.json(
    {
      google: googleConfigured,
      guest: guestModeEnabled,
      ...(dev
        ? {
            missing: [
              ...(usingTemporarySecret ? ["AUTH_SECRET"] : []),
              ...(googleConfigured ? [] : ["AUTH_GOOGLE_ID / AUTH_GOOGLE_SECRET"]),
              ...(process.env.GEMINI_API_KEY ? [] : ["GEMINI_API_KEY"]),
            ],
          }
        : {}),
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
