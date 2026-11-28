import { test, expect } from "@playwright/test";
import { mockChat } from "./mockChat";
import { chatMenu, closeHistory, lastReply, openHistory, openSettings, sendMessage, settingsReturnTarget, signInAsGuest, waitForHome } from "./helpers";

test.beforeEach(async ({ page }) => {
  await signInAsGuest(page);
});

test("My day works like a to-do list: quick add, check off, edit by tapping, clear completed", async ({ page }) => {
  const sheet = page.getByRole("dialog", { name: "My day", includeHidden: true });
  await expect(sheet).toHaveAttribute("inert", ""); // closed: not focusable

  await page.getByRole("button", { name: "My day", exact: true }).click();
  await expect(sheet).not.toHaveAttribute("inert");
  await expect(sheet.getByText("Nothing here yet.")).toBeVisible();
  await expect(sheet.getByText(/^Today · /)).toBeVisible();

  // quick add: Enter adds and keeps the cursor in the box for the next one
  const add = sheet.getByRole("textbox", { name: "New task" });
  for (const task of ["Call the dentist", "Buy milk", "Water plants"]) {
    await add.fill(task);
    await add.press("Enter");
    await expect(add).toBeFocused();
    await expect(add).toHaveValue("");
  }
  await expect(sheet.getByRole("checkbox")).toHaveCount(3);
  await expect(sheet.getByText("0 of 3 done")).toBeVisible();

  // check one off: it moves to Completed with a line through it
  const dentist = sheet.getByRole("checkbox", { name: "Call the dentist" });
  await dentist.click();
  await expect(dentist).toHaveAttribute("aria-checked", "true");
  await expect(sheet.getByText("1 of 3 done")).toBeVisible();
  const completed = sheet.getByRole("region", { name: "Completed" });
  await expect(completed.getByRole("button", { name: "Completed (1)" })).toBeVisible();
  await expect(completed.getByText("Call the dentist", { exact: true })).toHaveCSS("text-decoration-line", "line-through");

  // uncheck puts it back; check again
  await dentist.click();
  await expect(sheet.getByText("0 of 3 done")).toBeVisible();
  await dentist.click();

  // collapse / expand Completed
  await completed.getByRole("button", { name: "Completed (1)" }).click();
  await expect(completed.getByRole("checkbox")).toHaveCount(0);
  await completed.getByRole("button", { name: "Completed (1)" }).click();
  await expect(completed.getByRole("checkbox")).toHaveCount(1);

  // tap a task's text to edit it
  await sheet.getByText("Buy milk", { exact: true }).click();
  const title = sheet.getByRole("textbox", { name: "Task title" });
  await title.fill("Buy oat milk");
  await title.press("Enter");
  await expect(sheet.getByRole("checkbox", { name: "Buy oat milk" })).toBeVisible();

  // delete with Undo
  await sheet.getByRole("button", { name: "Delete Water plants" }).click();
  await expect(page.getByRole("status")).toContainText('Deleted "Water plants"');
  await page.getByRole("status").getByRole("button", { name: "Undo" }).click();
  await expect(sheet.getByRole("checkbox", { name: "Water plants" })).toBeVisible();

  // clear completed, with Undo
  await completed.getByRole("button", { name: "Clear completed" }).click();
  await expect(page.getByRole("status")).toContainText("Cleared 1 completed task");
  await expect(sheet.getByRole("checkbox", { name: "Call the dentist" })).toHaveCount(0);
  await page.getByRole("status").getByRole("button", { name: "Undo" }).click();
  await expect(sheet.getByRole("checkbox", { name: "Call the dentist" })).toBeVisible();

  await page.getByRole("button", { name: "Close", exact: true }).click();
  await expect(sheet).toHaveAttribute("inert", "");
});

test("History lists past chats, reopens one, deletes with undo (sidebar on desktop, drawer on mobile)", async ({ page, isMobile }) => {
  await mockChat(page);
  await sendMessage(page, "Remember this chat");
  await lastReply(page);
  await page.getByRole("button", { name: "New chat" }).click();
  const log = page.getByRole("log", { name: "Conversation" });
  await expect(log.getByText("Remember this chat")).toHaveCount(0);

  let history = await openHistory(page);
  if (isMobile) await expect(history.getByRole("button", { name: "Close chat history" })).toBeFocused();
  await history.getByRole("button", { name: /^Remember this chat/ }).click();
  if (isMobile) await expect(history).toHaveCount(0); // the drawer closes after picking a chat
  await expect(log.getByText("Remember this chat", { exact: true })).toBeVisible();

  if (isMobile) {
    // Escape closes the drawer and focus goes back to the header button
    history = await openHistory(page);
    await page.keyboard.press("Escape");
    await expect(history).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Chat history" })).toBeFocused();
  } else {
    // the sidebar collapses to an icon rail, stays that way after a reload, and expands again
    await history.getByRole("button", { name: "Collapse sidebar" }).click();
    await expect(history).toHaveCount(0);
    const rail = page.getByRole("navigation", { name: "Sidebar" });
    await expect(rail).toBeVisible();
    await page.reload();
    await waitForHome(page);
    await expect(rail).toBeVisible();
    await expect(rail.getByRole("button", { name: "Start a new chat" })).toBeVisible();
    await rail.getByRole("button", { name: "Expand sidebar" }).click();
    await expect(page.getByRole("navigation", { name: "Chat history" })).toBeVisible();
  }

  // Delete + Undo
  history = await openHistory(page);
  await chatMenu(history, "Remember this chat", "Delete");
  await expect(history.getByText("No conversations yet.")).toBeVisible();
  await page.getByRole("status").getByRole("button", { name: "Undo" }).click();
  await expect(history.getByRole("button", { name: /^Remember this chat/ })).toBeVisible();
  await closeHistory(page);
});

test("Settings sheet opens and closes (button, backdrop, Escape)", async ({ page }) => {
  let dialog = await openSettings(page);
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await expect(dialog).toHaveCount(0);

  dialog = await openSettings(page);
  await page.getByRole("button", { name: "Close settings" }).click({ position: { x: 5, y: 5 } });
  await expect(dialog).toHaveCount(0);

  dialog = await openSettings(page);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(await settingsReturnTarget(page)).toBeFocused();
});

test("Context popover opens, picks a day, is sent with the message, and closes", async ({ page }) => {
  const requests = await mockChat(page);
  const trigger = page.locator('button[aria-haspopup="listbox"]');
  await expect(trigger).toHaveText("Today");

  await trigger.click();
  const popover = page.getByRole("listbox", { name: "Conversation context" });
  await expect(popover).toBeVisible();
  await expect(popover.getByRole("option", { name: "Today" })).toBeFocused();
  await popover.getByRole("option", { name: "Tomorrow" }).click();
  await expect(popover).toHaveCount(0);
  await expect(trigger).toHaveText("Tomorrow");

  await sendMessage(page, "Plans?");
  await lastReply(page);
  expect(requests[0].context).toEqual({ label: "Tomorrow", iso: "tomorrow" });
  const tomorrow = await page.evaluate(() => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  });
  expect(requests[0].resolvedContext).toMatchObject({ start: tomorrow, end: tomorrow });
  await expect(page.getByText("for Tomorrow")).toBeVisible();

  // Escape and outside clicks close it
  await trigger.click();
  await expect(popover).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(popover).toHaveCount(0);
  await trigger.click();
  await page.mouse.click(10, 300);
  await expect(popover).toHaveCount(0);
});

test("Settings persist after reload: persona, custom instructions, voice language", async ({ page }) => {
  let dialog = await openSettings(page);
  await dialog.locator('[aria-controls="persona-list"]').click();
  await dialog.getByRole("option", { name: "Custom" }).click();
  await dialog.getByLabel(/Custom instructions/).fill("Answer like a pirate.");
  await dialog.locator('[aria-controls="voice-language-list"]').click();
  await dialog.getByRole("option", { name: "Hindi" }).click();
  await dialog.getByRole("radio", { name: "Dark" }).click();
  await page.keyboard.press("Escape");

  await page.reload();
  await waitForHome(page);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

  dialog = await openSettings(page);
  await expect(dialog.locator('[aria-controls="persona-list"]')).toHaveText("Custom");
  await expect(dialog.getByLabel(/Custom instructions/)).toHaveValue("Answer like a pirate.");
  await expect(dialog.locator('[aria-controls="voice-language-list"]')).toHaveText("Hindi");
  await expect(dialog.getByRole("radio", { name: "Dark" })).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0); // closed (after its exit animation) before sending

  // ...and the chat request carries them
  const requests = await mockChat(page);
  await sendMessage(page, "Ahoy?");
  await lastReply(page);
  expect(requests[0]).toMatchObject({ persona: "custom", customInstructions: "Answer like a pirate." });
});
