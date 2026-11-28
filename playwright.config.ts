import fs from "node:fs";
import { defineConfig, devices } from "@playwright/test";

// Same files Next reads (.env.local wins). Values already in the environment are never overridden.
for (const file of [".env.local", ".env"]) {
  if (!fs.existsSync(file)) continue;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (match && process.env[match[1]] === undefined) process.env[match[1]] = match[2].replace(/^["']|["']$/g, "");
  }
}

/**
 * End-to-end tests. `npm run test:e2e` builds the app and starts it with `next start` on port 3210
 * (so it won't collide with `npm run dev` on 3000):
 * - guest sign-in is forced on and Google sign-in is blanked out, so no OAuth is needed;
 * - /api/chat is mocked inside each test (tests/e2e/mockChat.ts), so no Gemini key or quota is used.
 *   Only tests/e2e/api-live.spec.ts calls the real API, and only when GEMINI_API_KEY is set.
 *
 * Browser: the installed Google Chrome (`channel: "chrome"`). Without Chrome, run
 * `npx playwright install chromium` and set PW_CHANNEL= (empty) to use Playwright's Chromium.
 */
const PORT = Number(process.env.E2E_PORT || 3210);
const baseURL = `http://localhost:${PORT}`;
const channel = process.env.PW_CHANNEL ?? "chrome";

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : 4,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  reporter: [["list"], ["html", { open: "never", outputFolder: "playwright-report" }]],
  use: {
    baseURL,
    ...(channel ? { channel } : {}),
    // The production build registers a service worker; block it so page.route() mocks always apply.
    serviceWorkers: "block",
    // Skips the 4-second splash in most tests (the splash test turns motion back on).
    reducedMotion: "reduce",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "desktop",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 } },
    },
    {
      name: "mobile",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 3,
        isMobile: true,
        hasTouch: true,
        userAgent:
          "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
      },
    },
  ],
  webServer: {
    command: `npm run build && npx next start -p ${PORT}`,
    url: `${baseURL}/signin`,
    timeout: 240_000,
    reuseExistingServer: !process.env.CI,
    stdout: "ignore",
    stderr: "pipe",
    env: {
      AUTH_GUEST_MODE: "true",
      // Empty values win over .env / .env.local, so the sign-in page only offers guest mode.
      AUTH_GOOGLE_ID: "",
      AUTH_GOOGLE_SECRET: "",
      GOOGLE_CLIENT_ID: "",
      GOOGLE_CLIENT_SECRET: "",
      // Production refuses to start without a secret; use the real one if set, else a test-only value.
      AUTH_SECRET: process.env.AUTH_SECRET || "e2e-test-secret-not-for-production-0123456789abcdef",
    },
  },
});
