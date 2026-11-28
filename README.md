<p align="center">
  <img src="public/logo.svg" width="96" height="96" alt="Puddle">
</p>

<h1 align="center">Puddle</h1>

<p align="center">A friendly AI assistant: chat, voice, files, and a to-do list for your day.<br>
Built with Next.js 16, React 19, Auth.js and Google Gemini.</p>

---

## Features

- **Ask anything** — explanations, writing, code, maths, summaries, advice. Replies stream in with Markdown, code
  blocks and tables. Copy, retry, stop a reply, or edit and resend your last message.
- **Files** — attach images, **PDFs** and text files (txt, md, csv, json, code…) with 📎, drag and drop, or paste.
  Puddle reads them and answers from their content; they stay attached for follow-up questions in the same chat.
- **Voice** — 🎤 in the text box to speak instead of typing. Tap Puddle (the blob) for a hands-free conversation:
  speak, pause, hear the reply. English, Hindi, Kannada, Spanish, French and German.
- **My day** — a to-do list: tick tasks off, quick-add with Enter, due times and reminders (notifications),
  edit, reorder by dragging, clear completed. You can also just ask: *"add buy milk and call mom at 6"*.
- **History** — every chat is saved in your browser. Search, rename, export as Markdown or text, delete.
- **Looks and feels good** — Claude-style responsive layout (sidebar on laptops, drawer on phones), light and dark
  themes, smooth animations that respect "reduce motion", keyboard and screen-reader friendly.
- **Installable** — works as an app (PWA) with an offline page.

## Quick start

Requires **Node.js 22 or newer**.

```bash
git clone https://github.com/Abdulkalam04/AI-Bot.git
cd AI-Bot
npm install
cp .env.example .env.local     # then fill in the values below
npm run dev
```

Open http://localhost:3000 and sign in.

> **No Google login yet?** Leave the Google values empty and run `npm run dev`: the sign-in page offers
> **Continue as guest**, so you only need `GEMINI_API_KEY` to try it.

## Configuration

Put these in `.env.local` (git-ignored; never commit it). `.env.example` has the same list with notes.

| Variable | Required | What it is |
|---|---|---|
| `AUTH_SECRET` | yes (production) | Random secret that signs the login cookie. Create one with `npx auth secret` or `openssl rand -base64 33`. |
| `AUTH_GOOGLE_ID` | for Google login | OAuth client ID from Google Cloud (see below). |
| `AUTH_GOOGLE_SECRET` | for Google login | OAuth client secret from Google Cloud. |
| `GEMINI_API_KEY` | yes | Gemini API key from [Google AI Studio](https://aistudio.google.com/apikey). |
| `GEMINI_MODEL` | no | Model to use (default `gemini-2.5-flash`). Free-tier quotas are per model, so e.g. `gemini-3.5-flash-lite` helps when one runs out. |
| `AUTH_GUEST_MODE` | no | `true` forces the guest sign-in on (careful in production: anyone could use your Gemini key); `false` turns it off. Unset: on only in `npm run dev` without Google keys. |
| `AUTH_URL` | no | Your site's URL, only if Auth.js detects it wrongly behind a proxy. |

### Google sign-in (OAuth) — step by step

1. Open [Google Cloud Console](https://console.cloud.google.com/) and create (or pick) a project.
2. **APIs & Services → OAuth consent screen**: choose *External*, fill in the app name (Puddle), support email and
   developer email, and save. While the app is in *Testing*, add your own Google account under **Test users**.
3. **APIs & Services → Credentials → Create credentials → OAuth client ID**, type **Web application**.
4. **Authorized JavaScript origins**: `http://localhost:3000` (and later your production URL, e.g. `https://your-app.vercel.app`).
5. **Authorized redirect URIs**:
   - `http://localhost:3000/api/auth/callback/google`
   - later also `https://your-app.vercel.app/api/auth/callback/google`
6. Click **Create**, then copy the **Client ID** into `AUTH_GOOGLE_ID` and the **Client secret** into `AUTH_GOOGLE_SECRET`.
7. Restart the dev server. If Google shows `redirect_uri_mismatch`, the URI in step 5 doesn't exactly match the address you're using.

### Gemini API key

Create a key at [aistudio.google.com/apikey](https://aistudio.google.com/apikey) and put it in `GEMINI_API_KEY`.
Check it with `npm run test:gemini` (tests the key, the network and the app's request format, and says what's wrong).

## Deploy on Vercel

1. Push the repository to GitHub (already done for this repo).
2. On [vercel.com](https://vercel.com) → **Add New → Project** → import `AI-Bot`. Framework: Next.js (detected).
   Vercel uses Node 22 automatically (from `package.json`).
3. **Settings → Environment Variables** — add `AUTH_SECRET` (a new one, not your local one), `AUTH_GOOGLE_ID`,
   `AUTH_GOOGLE_SECRET`, `GEMINI_API_KEY` (and `GEMINI_MODEL` if you use one).
4. **Deploy.**
5. In Google Cloud → your OAuth client, add the production URL to *Authorized JavaScript origins* and
   `https://<your-domain>/api/auth/callback/google` to *Authorized redirect URIs*. Publish the OAuth consent screen
   (or keep it in *Testing* and add the people who should sign in as test users).

Any other Node host works too: `npm run build && npm start` with the same variables. Use HTTPS: the microphone,
notifications, install prompt and service worker need a secure origin (localhost counts as secure).

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Development server on http://localhost:3000 |
| `npm run build` / `npm start` | Production build / server |
| `npm run lint` · `npm run typecheck` | ESLint · TypeScript |
| `npm test` | Unit tests, then the end-to-end tests |
| `npm run test:unit` | Date handling, voice logic, reminder scheduling (no browser) |
| `npm run test:e2e` | Playwright on desktop and phone sizes; `/api/chat` is mocked, so no Gemini key or quota is needed. Uses your installed Google Chrome (or run `npx playwright install chromium` and `PW_CHANNEL= npm run test:e2e`). |
| `npm run test:gemini` | Checks your Gemini key and connection |

## Keyboard shortcuts

| Keys | Action |
|---|---|
| Enter | Send |
| Shift + Enter | New line |
| Esc | Close a sheet, menu or popover; stop speaking; end voice mode |
| Tab to Puddle, then Enter | Start a voice conversation |
| ↑ / ↓ on a task's grip | Move the task |

## Project structure

```
app/                 pages (home, sign-in), API routes, manifest, icons, error screens
  api/chat/          Gemini proxy: validates requests, streams replies, task tools, files
  api/auth/          Auth.js (Google + guest sign-in)
components/          UI: home, chat, composer, sidebar, My day, settings, mascot, splash
hooks/ + lib/voice/  speech-to-text and text-to-speech
lib/                 settings, chat history and tasks (stored in the browser), attachments,
                     reminders, export, rate limiting, error messages
public/              logo, app icons, service worker, offline page
scripts/             unit tests and the Gemini check
tests/e2e/           Playwright tests
auth.ts, proxy.ts    sign-in configuration and the "sign in first" redirect
```

## Good to know

- **Your data stays in your browser.** Chats, tasks and settings are saved in the browser (localStorage), not on a
  server. They don't sync between devices. Signing out clears them on that device.
- **Reminders** fire while Puddle is open (a tab or the installed app); there is no push server.
- **Voice** works best in Chrome or Edge. Firefox has no speech recognition (type instead); Kannada spoken replies
  need a Kannada voice installed on the device.
- **Files:** Word, Excel and PowerPoint aren't read yet — save as PDF (or CSV) first. Limits: 5 files per message,
  images 5 MB, PDFs 10 MB, text files 1 MB.
- **No live internet search:** answers come from the model's knowledge.
- **Free Gemini keys have small quotas** (requests per minute and per day). When reached, Puddle says so; wait, or
  set `GEMINI_MODEL` to another model.
- **Rate limiting** (30 messages per minute per user) is kept in server memory, so it's per server instance.
