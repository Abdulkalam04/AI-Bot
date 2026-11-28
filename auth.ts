import { randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import NextAuth from "next-auth";
import type { Provider } from "next-auth/providers";
import Credentials from "next-auth/providers/credentials";
import Google from "next-auth/providers/google";

const isDev = process.env.NODE_ENV === "development";
const isBuild = process.env.NEXT_PHASE === "phase-production-build";

const googleId = process.env.AUTH_GOOGLE_ID || process.env.GOOGLE_CLIENT_ID;
const googleSecret = process.env.AUTH_GOOGLE_SECRET || process.env.GOOGLE_CLIENT_SECRET;

/** Google sign-in is offered only when both OAuth values are set. */
export const googleConfigured = Boolean(googleId && googleSecret);

/**
 * Guest mode: a "Continue as guest" sign-in that needs no Google account, for local testing.
 * - AUTH_GUEST_MODE=true  → always on (also in production: anyone can then use your Gemini key!)
 * - AUTH_GUEST_MODE=false → always off
 * - unset                 → on in `next dev` when Google OAuth isn't configured, off otherwise
 */
export const guestModeEnabled =
  process.env.AUTH_GUEST_MODE === "true" ||
  (process.env.AUTH_GUEST_MODE !== "false" && isDev && !googleConfigured);

/** True when no AUTH_SECRET was provided and a temporary one is in use (development only). */
export const usingTemporarySecret = !(process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET);

function resolveSecret(): string | undefined {
  const configured = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET;
  if (configured) return configured;
  if (isBuild) return undefined; // not needed to build
  if (!isDev) {
    // Never fall back to a known value in production: anyone who knew it could forge a session.
    throw new Error("AUTH_SECRET is not set. Generate one with `npx auth secret` and add it to your environment.");
  }
  return developmentSecret();
}

/**
 * Development only: a random secret generated once per machine and kept in .next/ (git-ignored).
 * Next loads this file in several separate bundles (proxy, auth route, API routes); they must all
 * agree on the secret, or a cookie signed by one can't be read by another.
 */
function developmentSecret(): string {
  const shared = globalThis as typeof globalThis & { __puddleDevSecret?: string };
  if (shared.__puddleDevSecret) return shared.__puddleDevSecret;

  const file = path.join(process.cwd(), ".next", "dev-auth-secret");
  let secret = "";
  try {
    secret = fs.readFileSync(file, "utf8").trim();
  } catch {
    // not created yet
  }
  if (secret.length < 32) {
    secret = randomBytes(32).toString("hex");
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, secret, { mode: 0o600 });
    } catch {
      // read-only disk: the secret still works for this process
    }
  }
  console.warn(
    "\n⚠️  [auth] AUTH_SECRET is not set. Using a random development secret stored in .next/dev-auth-secret.\n" +
      "   Fine for local testing; production refuses to start without AUTH_SECRET. Fix: run `npx auth secret`.\n"
  );
  shared.__puddleDevSecret = secret;
  return secret;
}

const providers: Provider[] = [];
if (googleConfigured) {
  providers.push(Google({ clientId: googleId, clientSecret: googleSecret }));
}
if (guestModeEnabled) {
  providers.push(
    Credentials({
      id: "guest",
      name: "Guest",
      credentials: {},
      authorize: () => ({ id: `guest-${randomUUID()}`, name: "Guest" }),
    })
  );
}
if (providers.length === 0 && !isBuild) {
  console.warn(
    "\n⚠️  [auth] No sign-in method is configured. Set AUTH_GOOGLE_ID and AUTH_GOOGLE_SECRET,\n" +
      "   or, for local testing, use `npm run dev` (guest mode turns on automatically) or set AUTH_GUEST_MODE=true.\n"
  );
}

export const { handlers, signIn, signOut, auth } = NextAuth({
  secret: resolveSecret(),
  // Needed for `next start` / self-hosting; otherwise Auth.js rejects every request with "UntrustedHost".
  // Only safe when the app sits behind a proxy that sets the Host header (Vercel, Netlify, nginx, ...).
  trustHost: true,
  providers,
  session: { strategy: "jwt" },
  pages: {
    signIn: "/signin",
  },
  callbacks: {
    jwt({ token, user }) {
      if (user) {
        token.id = user.id;
      }
      return token;
    },
    session({ session, token }) {
      if (session.user && token.id) {
        session.user.id = token.id as string;
      }
      return session;
    },
  },
});
