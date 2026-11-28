import { test, expect } from "@playwright/test";
import { composer, openSettings, signInAsGuest } from "./helpers";

/* ---------------- 8. Install as an app (PWA) ---------------- */

test("manifest is valid and its icons exist at the declared sizes", async ({ request, page }) => {
  const res = await request.get("/manifest.webmanifest");
  expect(res.ok()).toBe(true);
  expect(res.headers()["content-type"]).toContain("application/manifest+json");
  const manifest = await res.json();
  expect(manifest).toMatchObject({
    id: "/",
    name: "Puddle",
    short_name: "Puddle",
    start_url: "/",
    scope: "/",
    display: "standalone",
    theme_color: "#463ac5",
  });
  expect(manifest.background_color).toMatch(/^#[0-9a-f]{6}$/i);
  const purposes = manifest.icons.map((i: { purpose: string }) => i.purpose);
  expect(purposes).toContain("maskable");
  for (const icon of manifest.icons as Array<{ src: string; sizes: string; type: string }>) {
    const img = await request.get(icon.src);
    expect(img.ok(), icon.src).toBe(true);
    expect(img.headers()["content-type"]).toBe(icon.type);
    const png = await img.body();
    const [w, h] = [png.readUInt32BE(16), png.readUInt32BE(20)]; // PNG IHDR
    expect(`${w}x${h}`, icon.src).toBe(icon.sizes);
  }
  expect(manifest.icons.some((i: { sizes: string }) => i.sizes === "192x192")).toBe(true);
  expect(manifest.icons.some((i: { sizes: string }) => i.sizes === "512x512")).toBe(true);

  await page.goto("/signin");
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute("href", /manifest\.webmanifest/);
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveCount(1);
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute("content", "#463ac5");
});

test.describe("offline", () => {
  test.use({ serviceWorkers: "allow" });

  test("the service worker serves the app offline, and an offline page for anything not cached", async ({ page, context }) => {
    await signInAsGuest(page);
    await page.evaluate(() => navigator.serviceWorker.ready);
    // The first load registers the worker; the next loads go through it and fill its cache.
    await page.reload();
    await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
    await page.reload();
    await expect(composer(page)).toBeVisible();

    await context.setOffline(true);
    await page.reload();
    await expect(composer(page)).toBeVisible(); // the app shell came from the cache
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

    await page.goto("/signin"); // never cached
    await expect(page.getByRole("heading", { name: "You're offline" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();

    await context.setOffline(false);
    // The page reloads itself on "online" (Chrome usually fires it already; dispatching it may race that reload).
    await page.evaluate(() => window.dispatchEvent(new Event("online"))).catch(() => {});
    // Right after reconnecting, the first reload can still fail and show the offline page again;
    // "Try again" is the user's way out, so use it until the real page is back.
    await expect(async () => {
      if (await page.getByRole("heading", { name: "You're offline" }).isVisible()) {
        await page.getByRole("button", { name: "Try again" }).click({ timeout: 1000 }).catch(() => {});
      }
      await expect(page.getByRole("heading", { name: "You're offline" })).toHaveCount(0, { timeout: 1500 });
    }).toPass({ timeout: 15_000 });
  });

  test("the offline page works on its own, without signing in", async ({ page }) => {
    await page.goto("/offline.html");
    await expect(page.getByRole("heading", { name: "You're offline" })).toBeVisible();
    await expect(page).toHaveURL(/offline\.html$/); // not redirected to /signin
  });
});

test("Settings offers Install when the browser allows it", async ({ page }) => {
  await signInAsGuest(page);
  // Simulate Chrome's install event (it only fires for real once the site meets install criteria).
  await page.evaluate(() => {
    const event = new Event("beforeinstallprompt") as Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };
    event.prompt = async () => {
      (window as unknown as { __prompted: boolean }).__prompted = true;
    };
    event.userChoice = Promise.resolve({ outcome: "accepted" });
    window.dispatchEvent(event);
  });
  await openSettings(page);
  await page.getByRole("button", { name: "Install Puddle" }).click();
  expect(await page.evaluate(() => (window as unknown as { __prompted?: boolean }).__prompted)).toBe(true);
  await expect(page.getByRole("button", { name: "Install Puddle" })).toHaveCount(0); // one prompt per event
});
