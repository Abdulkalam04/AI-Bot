import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { mockChat } from "./mockChat";
import { FAKE_SPEECH } from "./fakeSpeech";
import { closeHistory, lastReply, openHistory, openSettings, sendMessage, signInAsGuest } from "./helpers";

/* ---------------- 9. Accessibility: axe-core on every screen and state ---------------- */
async function audit(page: Page, label: string) {
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "best-practice"]).analyze();
  const summary = results.violations.map(
    (v) => `${label} · ${v.id} (${v.impact}): ${v.help}\n    ${v.nodes.slice(0, 4).map((n) => n.target.join(" ")).join("\n    ")}`
  );
  expect(summary, summary.join("\n")).toEqual([]);
}

for (const scheme of ["light", "dark"] as const) {
  test.describe(`${scheme} theme`, () => {
    test.use({ colorScheme: scheme });

    test("sign-in, home, chat, sheets and popover have no axe violations", async ({ page }) => {
      await page.goto("/signin");
      await expect(page.getByRole("button", { name: "Continue as guest" })).toBeVisible();
      await audit(page, "signin");

      await signInAsGuest(page);
      await audit(page, "home");

      await mockChat(page, () => [{ type: "text", text: "Here you go:\n\n- one\n- **two**\n\n`code` and [a link](https://example.com)" }]);
      await sendMessage(page, "Show me a list");
      await lastReply(page);
      await audit(page, "chat");

      await openHistory(page);
      await page.waitForTimeout(500);
      await audit(page, "history");
      await closeHistory(page);

      await openSettings(page);
      await page.waitForTimeout(500);
      await audit(page, "settings");
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog", { name: "Settings" })).toHaveCount(0);

      await page.getByRole("button", { name: "New chat" }).click();
      await page.getByRole("button", { name: "My day", exact: true }).click();
      await page.getByRole("textbox", { name: "New task" }).fill("Water plants");
      await page.getByRole("button", { name: "Add", exact: true }).click();
      await page.waitForTimeout(500);
      await audit(page, "my day");
      await page.keyboard.press("Escape");

      await page.locator('button[aria-haspopup="listbox"]').click();
      await audit(page, "context popover");
    });
  });
}

test.describe("keyboard and screen reader", () => {
  test.skip(({ isMobile }) => isMobile, "keyboard behaviour: desktop");

  test("chat is a live log with speaker labels; focus rings are visible", async ({ page }) => {
    await signInAsGuest(page);
    await mockChat(page, () => [{ type: "text", text: "Sure thing." }]);
    await sendMessage(page, "Hello there");
    await lastReply(page);
    const log = page.getByRole("log", { name: "Conversation" });
    await expect(log).toContainText("You said: Hello there");
    await expect(log).toContainText("Puddle said: Sure thing.");

    // keyboard focus draws a ring (mouse clicks don't, thanks to :focus-visible)
    await page.keyboard.press("Tab");
    const focused = page.locator(":focus");
    const outline = await focused.evaluate((el) => {
      const cs = getComputedStyle(el);
      return { style: cs.outlineStyle, width: parseFloat(cs.outlineWidth) };
    });
    expect(outline.style).toBe("solid");
    expect(outline.width).toBeGreaterThanOrEqual(2);
  });

  test("Tab stays inside the History drawer; Settings radios move with the arrow keys", async ({ page }) => {
    await page.setViewportSize({ width: 820, height: 900 }); // tablet width: History is a drawer
    await signInAsGuest(page);
    await page.getByRole("button", { name: "Chat history" }).click();
    const history = page.getByRole("dialog", { name: "Chat history" });
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press("Tab");
      expect(await history.evaluate((d) => d.contains(document.activeElement))).toBe(true);
    }
    await page.keyboard.press("Escape");
    await expect(history).toHaveCount(0);

    await openSettings(page);
    const appearance = page.getByRole("radiogroup", { name: "Appearance" });
    await appearance.getByRole("radio", { name: "System" }).focus();
    await page.keyboard.press("ArrowLeft");
    await expect(appearance.getByRole("radio", { name: "Dark" })).toHaveAttribute("aria-checked", "true");
    await expect(appearance.getByRole("radio", { name: "Dark" })).toBeFocused();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  });

  test("My day takes focus, traps Tab, and gives focus back on Esc", async ({ page }) => {
    await signInAsGuest(page);
    const chip = page.getByRole("button", { name: "My day", exact: true });
    await chip.focus();
    await page.keyboard.press("Enter");
    const sheet = page.getByRole("dialog", { name: "My day" });
    await expect.poll(() => sheet.evaluate((d) => d.contains(document.activeElement))).toBe(true);
    for (let i = 0; i < 5; i++) {
      await page.keyboard.press("Tab");
      expect(await sheet.evaluate((d) => d.contains(document.activeElement))).toBe(true);
    }
    await page.keyboard.press("Escape");
    await expect(chip).toBeFocused();
  });

  test("voice mode: the mascot gets focus and the hidden screen behind can't be reached", async ({ page }) => {
    await page.addInitScript(FAKE_SPEECH);
    await signInAsGuest(page);
    await page.getByRole("button", { name: "Talk to Puddle (voice mode)" }).click();
    const mascot = page.getByRole("button", { name: /Send what I said|Start listening/ });
    await expect(mascot).toBeFocused({ timeout: 5000 });
    const reachable = new Set<string>();
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press("Tab");
      reachable.add((await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))) ?? "");
    }
    expect([...reachable].sort()).toEqual(
      expect.arrayContaining(["End voice mode", "Mute spoken replies"])
    );
    for (const hidden of ["Settings", "Chat history", "New chat", "Send", "Dictate"]) expect(reachable.has(hidden), hidden).toBe(false);
    await page.getByRole("button", { name: "End voice mode" }).click();
    await expect(page.getByRole("textbox", { name: "Message Puddle" })).toBeFocused();
  });
});
