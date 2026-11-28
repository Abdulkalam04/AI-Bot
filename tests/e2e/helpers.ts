import { expect, type Locator, type Page } from "@playwright/test";

/** Signs in with "Continue as guest" and waits until the home screen is ready. */
export async function signInAsGuest(page: Page) {
  await page.goto("/signin");
  await page.getByRole("button", { name: "Continue as guest" }).click();
  await page.waitForURL((url) => url.pathname === "/");
  await waitForHome(page);
}

/** Waits for the splash to finish (instant with reduced motion) and the composer to be usable. */
export async function waitForHome(page: Page) {
  await expect(page.locator("canvas")).toHaveCount(0, { timeout: 15_000 }); // the splash canvas is gone
  await expect(composer(page)).toBeVisible();
}

export const composer = (page: Page) => page.getByPlaceholder("Ask Puddle anything");

/** Types a message and sends it with Enter. */
export async function sendMessage(page: Page, text: string) {
  await composer(page).fill(text);
  await composer(page).press("Enter");
}

/** The text of the last assistant reply, once it has finished (Copy button enabled). */
export async function lastReply(page: Page) {
  const copy = page.getByRole("button", { name: "Copy reply" }).last();
  await expect(copy).toBeEnabled();
  return copy.locator("xpath=../..").innerText();
}

/**
 * Chat history: on laptops/desktops (≥1024 px) it's the sidebar (a <nav>; expanded from its icon rail if
 * collapsed); on phones and tablets it's a drawer (a dialog) opened with the ☰ button. Returns whichever shows.
 */
export async function openHistory(page: Page) {
  const docked = page.getByRole("navigation", { name: "Chat history" });
  const expand = page.getByRole("button", { name: "Expand sidebar" });
  const menuButton = page.getByRole("button", { name: "Chat history", exact: true });
  await expect(docked.or(expand).or(menuButton).first()).toBeVisible();
  if (await docked.isVisible()) return docked;
  if (await expand.isVisible()) {
    await expand.click();
    await expect(docked).toBeVisible();
    return docked;
  }
  await menuButton.click();
  const drawer = page.getByRole("dialog", { name: "Chat history" });
  await expect(drawer).toBeVisible();
  return drawer;
}

/** Closes the history drawer (no-op when the sidebar is docked). */
export async function closeHistory(page: Page) {
  const drawer = page.getByRole("dialog", { name: "Chat history" });
  if (await drawer.isVisible()) {
    await page.keyboard.press("Escape");
    await expect(drawer).toHaveCount(0);
  }
}

/** Opens a chat's ⋯ menu in the history and picks an item ("Rename", "Export as Markdown (.md)", "Delete", …). */
export async function chatMenu(history: Locator, title: string, item?: string) {
  await history.getByRole("button", { name: `More options for "${title}"` }).click();
  const menu = history.getByRole("menu");
  await expect(menu).toBeVisible();
  if (item) await menu.getByRole("menuitem", { name: item }).click();
  return menu;
}

/** Opens Settings (the account button at the bottom of the sidebar or drawer) and returns the dialog. */
export async function openSettings(page: Page) {
  const account = page.getByRole("button", { name: "Settings and account" });
  if (!(await account.first().isVisible())) await openHistory(page); // phones: it's in the drawer
  await account.first().click();
  const dialog = page.getByRole("dialog", { name: "Settings" });
  await expect(dialog).toBeVisible();
  return dialog;
}

/** Where focus returns after Settings closes: the account button (desktop) or the ☰ button (phones). */
export async function settingsReturnTarget(page: Page) {
  const wide = page.viewportSize()!.width >= 1024;
  return wide ? page.getByRole("button", { name: "Settings and account" }) : page.getByRole("button", { name: "Chat history", exact: true });
}

/** A 1×1 PNG. */
export const PNG_1PX = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64"
);
