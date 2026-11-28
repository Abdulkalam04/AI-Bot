import { test, expect } from "@playwright/test";
import { composer, lastReply, sendMessage, signInAsGuest } from "./helpers";
import { mockChat } from "./mockChat";

test.describe("splash and layout", () => {
  test.use({ reducedMotion: "no-preference" });

  test("splash plays, then home appears", async ({ page }) => {
    await page.goto("/signin");
    await page.getByRole("button", { name: "Continue as guest" }).click();
    await page.waitForURL((url) => url.pathname === "/");

    const canvas = page.locator("canvas");
    await expect(canvas).toBeVisible(); // the splash animation is running
    await expect(canvas).toHaveCount(0, { timeout: 10_000 }); // ~4.2 s, then it removes itself
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByText("How can I help?")).toBeVisible();
    await expect(composer(page)).toBeVisible();
  });
});

test("layout fits the viewport (no sideways scrolling) and core controls are reachable", async ({ page }) => {
  await signInAsGuest(page);
  const { scrollWidth, innerWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(scrollWidth).toBeLessThanOrEqual(innerWidth);

  // phones/tablets: ☰ (history drawer, Settings at its bottom) and New chat in the header; laptops/desktops: the sidebar
  const wide = page.viewportSize()!.width >= 1024;
  const controls = wide
    ? ["Settings and account", "Start a new chat", "Collapse sidebar", "Dictate", "Attach files", "Send", "Talk to Puddle (voice mode)"]
    : ["Chat history", "New chat", "Dictate", "Attach files", "Send", "Talk to Puddle (voice mode)"];
  for (const name of controls) {
    const button = page.getByRole("button", { name, exact: true });
    await expect(button, name).toBeVisible();
    await expect(button, name).toBeInViewport();
  }
  // one voice option in the text box (dictation); voice conversation is through the mascot
  await expect(page.getByRole("button", { name: "Voice mode", exact: true })).toHaveCount(0);
  if (wide) {
    // the conversation column sits centred in the space next to the sidebar
    const sidebar = (await page.getByRole("navigation", { name: "Chat history" }).boundingBox())!;
    const box = (await composer(page).boundingBox())!;
    const mainCentre = sidebar.x + sidebar.width + (page.viewportSize()!.width - sidebar.width) / 2;
    expect(Math.abs(box.x + box.width / 2 - mainCentre)).toBeLessThan(30);
  }
  const box = await composer(page).boundingBox();
  const viewport = page.viewportSize()!;
  expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height);
});

test.describe("responsive layout", () => {
  test.skip(({ isMobile }) => isMobile, "sizes are set per case");

  const sizes = [
    { name: "phone-small", width: 360, height: 740, docked: false },
    { name: "phone", width: 390, height: 844, docked: false },
    { name: "tablet", width: 820, height: 1180, docked: false },
    { name: "laptop", width: 1366, height: 768, docked: true },
    { name: "desktop", width: 1920, height: 1080, docked: true },
  ];
  for (const size of sizes) {
    test(`${size.name} ${size.width}×${size.height}`, async ({ page }) => {
      await page.setViewportSize({ width: size.width, height: size.height });
      await signInAsGuest(page);
      await mockChat(page, () => [{ type: "text", text: "Here is a reply that is long enough to wrap onto a few lines so we can see how wide the conversation column gets on this screen size." }]);
      await sendMessage(page, "How does this look on my screen?");
      await lastReply(page);

      // no sideways scrolling, composer fully on screen
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(size.width);
      const composerBox = (await composer(page).locator("xpath=..").boundingBox())!;
      expect(composerBox.y + composerBox.height).toBeLessThanOrEqual(size.height);
      expect(composerBox.x).toBeGreaterThanOrEqual(0);

      // history: docked sidebar on laptops/desktops, drawer button on phones/tablets
      const sidebar = page.getByRole("navigation", { name: "Chat history" });
      if (size.docked) {
        await expect(sidebar).toBeVisible();
        await expect(page.getByRole("button", { name: "Chat history", exact: true })).toBeHidden();
      } else {
        await expect(sidebar).toHaveCount(0);
        await expect(page.getByRole("button", { name: "Chat history", exact: true })).toBeVisible();
      }

      // the conversation column: full width on phones, a readable centred column on big screens
      const main = size.docked ? size.width - (await sidebar.boundingBox())!.width : size.width;
      expect(composerBox.width).toBeLessThanOrEqual(Math.min(main, 800));
      if (size.width >= 640) {
        expect(composerBox.width).toBeGreaterThan(560); // tablets and up: a centred column
        const centre = (size.docked ? size.width - main : 0) + main / 2;
        expect(Math.abs(composerBox.x + composerBox.width / 2 - centre)).toBeLessThan(20);
      } else {
        expect(composerBox.width).toBeGreaterThan(main - 60); // phones: edge to edge (with padding)
      }

      await page.screenshot({ path: `test-results/states/responsive-${size.name}.png` });
    });
  }
});
