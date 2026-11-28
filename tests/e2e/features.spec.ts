import { test, expect } from "@playwright/test";
import { chatMenu, lastReply, openHistory, openSettings, sendMessage, signInAsGuest, waitForHome } from "./helpers";
import { mockChat } from "./mockChat";

/* ---------------- 1. Dark mode ---------------- */
test.describe("dark mode", () => {
  test.use({ colorScheme: "dark" });

  test("follows the system, can be overridden in Settings, and the choice persists", async ({ page }) => {
    await signInAsGuest(page);
    const html = page.locator("html");
    await expect(html).toHaveAttribute("data-theme", "dark"); // System (default) + dark OS
    expect(await html.evaluate((el) => getComputedStyle(el).colorScheme)).toBe("dark");
    const bg = await page.locator("body").evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(bg).toBe("rgb(23, 23, 25)");

    const settings = await openSettings(page);
    await expect(settings.getByRole("radio", { name: "System" })).toHaveAttribute("aria-checked", "true");
    await settings.getByRole("radio", { name: "Light" }).click();
    await expect(html).toHaveAttribute("data-theme", "light");
    await page.keyboard.press("Escape");

    await page.reload();
    await waitForHome(page);
    await expect(html).toHaveAttribute("data-theme", "light"); // no flash back to dark

    // Back to System: follows the OS again, live
    await (await openSettings(page)).getByRole("radio", { name: "System" }).click();
    await expect(html).toHaveAttribute("data-theme", "dark");
    await page.emulateMedia({ colorScheme: "light" });
    await expect(html).toHaveAttribute("data-theme", "light");
  });
});

/* ---------------- 2. Copy, regenerate, stop ---------------- */
test.describe("reply actions", () => {
  test("Copy puts the reply on the clipboard; Retry asks again", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await signInAsGuest(page);
    let n = 0;
    const requests = await mockChat(page, () => [{ type: "text", text: `Answer number ${++n}.` }]);
    await sendMessage(page, "Give me an answer");
    expect(await lastReply(page)).toContain("Answer number 1.");

    await page.getByRole("button", { name: "Copy reply" }).click();
    await expect(page.getByRole("button", { name: "Copy reply" })).toContainText("Copied");
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("Answer number 1.");

    await page.getByRole("button", { name: "Regenerate reply" }).click();
    expect(await lastReply(page)).toContain("Answer number 2.");
    await expect(page.getByText("Answer number 1.")).toHaveCount(0); // replaced, not added
    expect(requests).toHaveLength(2);
    expect(requests[1].messages).toHaveLength(1); // the old turn isn't sent twice
  });

  test("Stop generating ends a reply that is still coming", async ({ page }) => {
    await signInAsGuest(page);
    let aborted = false;
    await page.route("**/api/chat", async (route) => {
      // never answers: the request stays open until the app aborts it
      await new Promise((resolve) => setTimeout(resolve, 20_000)).catch(() => {});
      aborted = true;
      await route.abort().catch(() => {});
    });
    await sendMessage(page, "Write a very long essay");
    const typing = page.getByRole("status", { name: "Puddle is typing" });
    await expect(typing).toBeVisible();
    await page.getByRole("button", { name: "Stop generating" }).click();
    await expect(typing).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Stop generating" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Send", exact: true })).toBeVisible(); // composer is back to Send
    expect(aborted).toBe(false); // stopped by the app, not by the server
  });
});

/* ---------------- 3. Edit and resend ---------------- */
test("the last user message can be edited and resent", async ({ page }) => {
  await signInAsGuest(page);
  const requests = await mockChat(page, (body) => [{ type: "text", text: `Echo: ${body.messages.at(-1)?.text}` }]);
  await sendMessage(page, "First question");
  await lastReply(page);
  await sendMessage(page, "Second questoin");
  expect(await lastReply(page)).toContain("Echo: Second questoin");

  // Only the last user message is editable
  const edit = page.getByRole("button", { name: "Edit message" });
  await expect(edit).toHaveCount(1);

  // Esc cancels without changes
  await edit.click();
  const box = page.getByRole("textbox", { name: "Edit your message" });
  await expect(box).toBeFocused();
  await expect(box).toHaveValue("Second questoin");
  await page.keyboard.press("Escape");
  await expect(box).toHaveCount(0);
  await expect(page.getByText("Second questoin", { exact: true })).toBeVisible();

  // Fix the typo; Shift+Enter adds a line, Enter sends
  await edit.click();
  await box.fill("Second question");
  await box.press("Shift+Enter");
  await expect(box).toHaveValue("Second question\n");
  await box.press("Enter");
  expect(await lastReply(page)).toContain("Echo: Second question");
  await expect(page.getByText("Second questoin")).toHaveCount(0);
  await expect(page.getByText("Echo: Second questoin")).toHaveCount(0);

  const resent = requests.at(-1)!;
  expect(resent.messages.map((m) => m.text)).toEqual(["First question", "Echo: First question", "Second question"]);
});

/* ---------------- 4. History: search, rename, delete ---------------- */
test("History search, rename (kept by autosave) and delete", async ({ page }) => {
  await signInAsGuest(page);
  await mockChat(page, (body) => [{ type: "text", text: `Reply about ${body.messages.at(-1)?.text}` }]);
  for (const text of ["Pasta recipe ideas", "Plan a trip to Lisbon"]) {
    await sendMessage(page, text);
    await lastReply(page);
    await page.getByRole("button", { name: "New chat" }).click();
    await expect(page.getByRole("button", { name: "Copy reply" })).toHaveCount(0);
  }

  let history = await openHistory(page);
  const search = history.getByRole("searchbox", { name: "Search chats" });
  const rows = history.getByRole("listitem");
  await expect(rows).toHaveCount(2);

  // search matches titles and message text (with a snippet)
  await search.fill("lisbon");
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("Plan a trip to Lisbon");
  await search.fill("reply about pasta");
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("Reply about Pasta recipe ideas"); // snippet from the reply
  await search.fill("zzz");
  await expect(history.getByText("No chats match “zzz”.")).toBeVisible();
  await search.press("Escape"); // first Esc clears the search; the drawer stays open
  await expect(search).toHaveValue("");
  await expect(rows).toHaveCount(2);

  // rename: Esc cancels, Enter saves
  await chatMenu(history, "Pasta recipe ideas", "Rename");
  const field = history.getByRole("textbox", { name: 'Rename "Pasta recipe ideas"' });
  await expect(field).toBeFocused();
  await field.fill("Ignored");
  await field.press("Escape");
  await expect(history).toBeVisible();
  await expect(history.getByText("Ignored")).toHaveCount(0);
  await chatMenu(history, "Pasta recipe ideas", "Rename");
  await history.getByRole("textbox", { name: 'Rename "Pasta recipe ideas"' }).fill("Dinner ideas 🍝");
  await page.keyboard.press("Enter");
  await expect(history.getByRole("button", { name: /^Dinner ideas 🍝/ })).toBeVisible();

  // continuing the renamed chat keeps the new name (autosave doesn't overwrite it)
  await history.getByRole("button", { name: /^Dinner ideas 🍝/ }).click();
  await sendMessage(page, "And a dessert?");
  await lastReply(page);
  await page.waitForTimeout(500); // autosave debounce
  await page.reload();
  await waitForHome(page);
  history = await openHistory(page);
  await expect(history.getByRole("button", { name: /^Dinner ideas 🍝/ })).toBeVisible();

  // delete
  await chatMenu(history, "Dinner ideas 🍝", "Delete");
  await expect(history.getByRole("listitem")).toHaveCount(1);
});

/* ---------------- 5. Export ---------------- */
test("a conversation exports as Markdown and as plain text", async ({ page }) => {
  await signInAsGuest(page);
  await mockChat(page, () => [{ type: "text", text: "Here's a plan:\n\n- **Boil** pasta\n- Add `salt`\n\nSee [the guide](https://example.com)." }]);
  await sendMessage(page, "How do I cook pasta?");
  await lastReply(page);
  await page.waitForTimeout(500); // autosave

  const history = await openHistory(page);
  const openMenu = () => chatMenu(history, "How do I cook pasta?");

  let menu = await openMenu();
  await expect(menu.getByRole("menuitem", { name: "Rename" })).toBeFocused();
  await page.keyboard.press("Escape"); // closes the menu, not the history
  await expect(menu).toHaveCount(0);
  await expect(history).toBeVisible();

  menu = await openMenu();
  const [md] = await Promise.all([page.waitForEvent("download"), menu.getByRole("menuitem", { name: "Export as Markdown (.md)" }).click()]);
  expect(md.suggestedFilename()).toMatch(/^puddle-how-do-i-cook-pasta-\d{4}-\d{2}-\d{2}\.md$/);
  const mdText = await (await import("node:fs/promises")).readFile((await md.path())!, "utf8");
  expect(mdText).toContain("# How do I cook pasta?");
  expect(mdText).toContain("**You:**\n\nHow do I cook pasta?");
  expect(mdText).toContain("**Puddle:**\n\nHere's a plan:\n\n- **Boil** pasta");

  menu = await openMenu();
  const [txt] = await Promise.all([page.waitForEvent("download"), menu.getByRole("menuitem", { name: "Export as plain text (.txt)" }).click()]);
  expect(txt.suggestedFilename()).toMatch(/\.txt$/);
  const plain = await (await import("node:fs/promises")).readFile((await txt.path())!, "utf8");
  expect(plain).toContain("You:\nHow do I cook pasta?");
  expect(plain).toContain("• Boil pasta");
  expect(plain).toContain("Add salt");
  expect(plain).toContain("See the guide (https://example.com).");
  expect(plain).not.toMatch(/\*\*|`/);
});

/* ---------------- 6. My day: due times, reminders, edit, delete, reorder ---------------- */
test.describe("My day tasks", () => {
  const openDay = async (page: import("@playwright/test").Page) => {
    await page.getByRole("button", { name: "My day", exact: true }).click();
    return page.getByRole("dialog", { name: "My day" });
  };
  const addTask = async (sheet: import("@playwright/test").Locator, title: string, time?: string) => {
    await sheet.getByRole("textbox", { name: "New task" }).fill(title);
    if (time) {
      await sheet.getByRole("button", { name: "Add a due time" }).click();
      await sheet.getByLabel("Due time (optional)").fill(time);
    }
    await sheet.getByRole("button", { name: "Add", exact: true }).click();
  };

  test("a due-time reminder fires a notification and an in-app toast", async ({ page }) => {
    // Record notifications instead of showing them (and say permission was granted).
    await page.addInitScript(() => {
      const shown: string[] = [];
      (window as unknown as { __notifications: string[] }).__notifications = shown;
      class FakeNotification {
        static permission = "default";
        static async requestPermission() {
          FakeNotification.permission = "granted";
          return "granted";
        }
        constructor(title: string, options?: { body?: string }) {
          shown.push(`${title} | ${options?.body ?? ""}`);
        }
      }
      (window as unknown as { Notification: unknown }).Notification = FakeNotification;
    });
    const today = new Date();
    today.setHours(9, 0, 0, 0);
    await page.clock.install({ time: today });
    await signInAsGuest(page);
    const sheet = await openDay(page);

    await sheet.getByRole("textbox", { name: "New task" }).fill("Stand-up call");
    await sheet.getByRole("button", { name: "Add a due time" }).click();
    await sheet.getByLabel("Due time (optional)").fill("09:02");
    await sheet.getByRole("button", { name: "Remind me at this time" }).click();
    await sheet.getByRole("button", { name: "Add", exact: true }).click();
    await expect(page.getByRole("status")).toContainText("Reminder set for 9:02");
    const bell = sheet.getByRole("button", { name: "Turn off reminder for Stand-up call" });
    await expect(bell).toHaveAttribute("aria-pressed", "true");
    await expect(sheet.getByText("9:02 AM")).toBeVisible();

    await page.clock.fastForward("03:00");
    await expect(page.getByRole("status")).toContainText("⏰ Stand-up call");
    const shown = await page.evaluate(() => (window as unknown as { __notifications: string[] }).__notifications);
    expect(shown).toEqual([expect.stringMatching(/^Stand-up call \| (Due now|Was due at) .*9:02/)]);

    // fires once only
    await page.clock.fastForward("10:00");
    expect(await page.evaluate(() => (window as unknown as { __notifications: string[] }).__notifications.length)).toBe(1);
  });

  test("edit title and time; Esc cancels without closing the sheet", async ({ page }) => {
    await signInAsGuest(page);
    const sheet = await openDay(page);
    await addTask(sheet, "Buy mlik", "18:00");
    await sheet.getByRole("button", { name: "Edit Buy mlik" }).click();
    const title = sheet.getByRole("textbox", { name: "Task title" });
    await title.fill("Never mind");
    await title.press("Escape");
    await expect(sheet).not.toHaveAttribute("inert");
    await expect(sheet.getByText("Buy mlik", { exact: true })).toBeVisible();

    await sheet.getByRole("button", { name: "Edit Buy mlik" }).click();
    await sheet.getByRole("textbox", { name: "Task title" }).fill("Buy milk");
    await sheet.getByLabel("Due time", { exact: true }).fill("19:30");
    await sheet.getByRole("button", { name: "Save" }).click();
    await expect(sheet.getByText("Buy milk", { exact: true })).toBeVisible();
    await expect(sheet.getByText("7:30 PM")).toBeVisible();
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("puddle-tasks")!)[0]);
    expect(saved.title).toBe("Buy milk");
    expect(saved.time).toMatch(/T19:30:00$/);
  });

  test("drag (pointer) and arrow keys reorder tasks, and the order is kept", async ({ page }) => {
    await signInAsGuest(page);
    const sheet = await openDay(page);
    for (const t of ["One", "Two", "Three"]) await addTask(sheet, t);
    const order = () => sheet.locator("[data-row-progress]").evaluateAll((rows) => rows.map((r) => r.querySelector('[class*="title"]')!.textContent));
    const initial = await order();
    expect(initial).toHaveLength(3);

    // keyboard: move the last one to the top
    const last = initial[2]!;
    await sheet.getByRole("button", { name: `Reorder ${last}.` }).focus();
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("ArrowUp");
    expect(await order()).toEqual([last, initial[0], initial[1]]);
    await expect(sheet.getByRole("button", { name: `Reorder ${last}.` })).toBeFocused();
    await expect(sheet.getByText(`${last} moved to position 1 of 3.`)).toBeAttached();

    // pointer: drag the top one below the second
    const handle = sheet.getByRole("button", { name: `Reorder ${last}.` });
    const box = (await handle.boundingBox())!;
    const rowHeight = await sheet.locator("[data-row-progress]").first().evaluate((r) => r.getBoundingClientRect().height);
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + rowHeight * 1.3, { steps: 8 });
    await page.mouse.up();
    const dragged = await order();
    expect(dragged).toEqual([initial[0], last, initial[1]]);

    await page.reload();
    await waitForHome(page);
    await openDay(page);
    expect(await order()).toEqual(dragged);
  });
});

/* ---------------- 7. Keyboard shortcuts ---------------- */
test("Enter sends, Shift+Enter adds a line, Esc closes every sheet", async ({ page, isMobile }) => {
  await signInAsGuest(page);
  const requests = await mockChat(page);
  const box = page.getByRole("textbox", { name: "Message Puddle" });
  await box.fill("Line one");
  await box.press("Shift+Enter");
  await box.pressSequentially("Line two");
  await expect(box).toHaveValue("Line one\nLine two");
  const height = await box.evaluate((el) => el.getBoundingClientRect().height);
  expect(height).toBeGreaterThan(30); // grew to two lines
  await box.press("Enter");
  await lastReply(page);
  expect(requests[0].messages.at(-1)!.text).toBe("Line one\nLine two");
  await expect(box).toHaveValue("");
  // the line break is kept in the bubble (rendered on two lines)
  const bubble = page.getByRole("log").getByText("Line one Line two", { exact: true });
  await expect(bubble).toBeVisible();
  expect(await bubble.evaluate((el) => el.getClientRects().length && el.getBoundingClientRect().height)).toBeGreaterThan(30);

  // Esc closes: My day, History, Settings, the context popover
  await page.getByRole("button", { name: "New chat" }).click();
  await page.getByRole("button", { name: "My day", exact: true }).click();
  const day = page.getByRole("dialog", { name: "My day", includeHidden: true });
  await expect(day).not.toHaveAttribute("inert");
  await page.keyboard.press("Escape");
  await expect(day).toHaveAttribute("inert", "");

  // History is a drawer on phones (Esc closes it) and a docked sidebar on desktops
  const history = await openHistory(page);
  if (isMobile) {
    await page.keyboard.press("Escape");
    await expect(history).toHaveCount(0);
  }
  await openSettings(page);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Settings" })).toHaveCount(0);
  await page.locator('button[aria-haspopup="listbox"]').click();
  await expect(page.getByRole("listbox", { name: "Conversation context" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("listbox", { name: "Conversation context" })).toHaveCount(0);

});

/* ---------------- The mascot watches you type ---------------- */
test.describe("mascot watches typing", () => {
  test.use({ reducedMotion: "no-preference" });

  test("typing brings it down above the text box, in a new chat and in a chat; it follows the caret and looks at the text", async ({ page }, testInfo) => {
    await signInAsGuest(page);
    await mockChat(page);
    const mascot = page.getByRole("button", { name: "Talk to Puddle (voice mode)", includeHidden: true });
    const box = page.getByRole("textbox", { name: "Message Puddle" });
    const card = box.locator("xpath=..");
    const geometry = async () => {
      const m = (await mascot.boundingBox())!;
      const c = (await card.boundingBox())!;
      return { x: m.x + m.width / 2, y: m.y + m.height / 2, bottom: m.y + m.height, cardTop: c.y };
    };
    /** Sitting above the box with a small gap (~18 px), not overlapping and not floating far away. */
    const expectAboveBox = (g: Awaited<ReturnType<typeof geometry>>) => {
      expect(g.bottom).toBeLessThanOrEqual(g.cardTop - 12);
      expect(g.bottom).toBeGreaterThan(g.cardTop - 26);
    };

    // 1) a brand-new chat (home screen): it comes down from the top as soon as you type
    await page.waitForTimeout(1500);
    const homeRest = await geometry();
    await box.click();
    await box.pressSequentially("Plan my day");
    await page.waitForTimeout(800);
    const newChat = await geometry();
    expect(newChat.y).toBeGreaterThan(homeRest.y + 200); // came all the way down
    expectAboveBox(newChat);
    await page.screenshot({ path: `test-results/states/${testInfo.project.name}-21-mascot-watching-new-chat.png` });

    // sending: it goes back while the chat starts
    await box.press("Enter");
    await expect(page.getByRole("button", { name: "Copy reply" })).toBeEnabled();
    await page.waitForTimeout(1500); // flies to its chat spot (bottom right)
    const chatRest = await geometry();

    // 2) inside the chat: comes down again, follows the caret
    await box.click();
    await box.pressSequentially("Hello");
    await page.waitForTimeout(700);
    const short = await geometry();
    expect(short.y).toBeGreaterThan(chatRest.y);
    expectAboveBox(short);
    await page.screenshot({ path: `test-results/states/${testInfo.project.name}-22-mascot-watching-in-chat.png` });

    await box.pressSequentially(" there, this is a longer sentence");
    await page.waitForTimeout(500);
    const long = await geometry();
    expect(long.x).toBeGreaterThan(short.x + 40); // moved along with the caret
    expectAboveBox(long);

    const eyes = await mascot.evaluate((el) => getComputedStyle(el.querySelector('[class*="eyes"]')!).transform);
    expect(eyes).not.toBe("none"); // looking down at the text

    // cleared: back to its spot
    await box.fill("");
    await page.waitForTimeout(700);
    const back = await geometry();
    expect(Math.abs(back.y - chatRest.y)).toBeLessThan(3);
    expect(Math.abs(back.x - chatRest.x)).toBeLessThan(3);
  });
});
