import { test, expect } from "@playwright/test";
import { mockChat, lastUserText } from "./mockChat";
import { composer, lastReply, sendMessage, signInAsGuest, PNG_1PX } from "./helpers";

test.beforeEach(async ({ page }) => {
  await signInAsGuest(page);
});

test("typed message gets a streamed reply (all chunks joined, saved to history)", async ({ page }) => {
  const requests = await mockChat(page);
  await sendMessage(page, "Hi Puddle");

  await expect(page.getByRole("log").getByText("Hi Puddle", { exact: true })).toBeVisible(); // user bubble
  expect(await lastReply(page)).toContain("Hello from the mock assistant. You said: Hi Puddle");
  await expect(composer(page)).toHaveValue("");

  expect(requests).toHaveLength(1);
  const body = requests[0];
  expect(body.messages.at(-1)).toMatchObject({ role: "user", text: "Hi Puddle" });
  expect(body.timeZone).toBeTruthy();
  expect(body.resolvedContext?.start).toMatch(/^\d{4}-\d{2}-\d{2}$/);

  // The next turn sends the earlier exchange as history.
  await sendMessage(page, "Second message");
  await expect.poll(() => requests.length).toBe(2);
  expect(requests[1].messages.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
});

test("a one-line reply without a trailing newline is shown", async ({ page }) => {
  await mockChat(page, () => [{ type: "text", text: "Short." }]);
  await sendMessage(page, "Say something short");
  expect(await lastReply(page)).toContain("Short.");
});

test("errors are shown inline with Try again, never a blank reply", async ({ page }) => {
  let fail = true;
  await mockChat(page, (body) =>
    fail ? { status: 429, json: { error: "Gemini is busy with too many requests right now.", source: "gemini" } } : [{ type: "text", text: `Recovered: ${lastUserText(body)}` }]
  );
  await sendMessage(page, "Will this fail?");
  const alert = page.getByRole("alert").filter({ hasText: "too many requests" });
  await expect(alert).toBeVisible();

  fail = false;
  await alert.getByRole("button", { name: "Try again" }).click();
  expect(await lastReply(page)).toContain("Recovered: Will this fail?");
  await expect(alert).toHaveCount(0);
});

test("a stream error part-way keeps the text that arrived and explains the failure", async ({ page }) => {
  await mockChat(page, () => [
    { type: "text", text: "Partial answer" },
    { type: "error", message: "The assistant ran into a problem. Please try again." },
  ]);
  await sendMessage(page, "Long question");
  await expect(page.getByText("Partial answer")).toBeVisible();
  await expect(page.getByRole("alert").filter({ hasText: "ran into a problem" })).toBeVisible();
});

test.describe("tasks via function calls", () => {
  test("create_task (two at once), list_tasks and complete_task", async ({ page }) => {
    const requests = await mockChat(page);

    // create_task ×2 in one reply, then the follow-up round with both results
    await sendMessage(page, "Add buy milk and water plants to my day");
    const created = await lastReply(page);
    expect(created).toContain("Added to My day");
    expect(created).toContain('I added "buy milk" and "water plants" to My day.');
    await expect.poll(() => requests.length).toBe(2);
    const followUp = requests[1].messages.slice(-4);
    expect(followUp.map((m) => m.functionCall?.name ?? m.functionResponse?.name)).toEqual([
      "create_task", "create_task", "create_task", "create_task",
    ]);
    const tasks = await page.evaluate(() => JSON.parse(localStorage.getItem("puddle-tasks") || "[]"));
    expect(tasks.map((t: { title: string }) => t.title).sort()).toEqual(["buy milk", "water plants"]);

    // list_tasks
    await sendMessage(page, "What's on my day?");
    await expect.poll(() => requests.length).toBe(4);
    const listed = await lastReply(page);
    expect(listed).toContain("buy milk (to do)");
    expect(listed).toContain("water plants (to do)");

    // complete_task needs an id → list_tasks first, then complete_task (three rounds)
    await sendMessage(page, "Mark buy milk as done");
    await expect.poll(() => requests.length).toBe(7);
    expect(await lastReply(page)).toContain('Nice work, "buy milk" is done.');
    const statuses = await page.evaluate(() =>
      Object.fromEntries(JSON.parse(localStorage.getItem("puddle-tasks") || "[]").map((t: { title: string; status: string }) => [t.title, t.status]))
    );
    expect(statuses).toEqual({ "buy milk": "done", "water plants": "in_progress" });

    // While the chat is showing, the home screen behind it (with the My day chip) is inert.
    // (Playwright's role queries ignore `inert`, so check the attribute itself.)
    const chipIsInert = await page.getByRole("button", { name: "My day", exact: true }).evaluate((el) => !!el.closest("[inert]"));
    expect(chipIsInert).toBe(true);
    // ...back on home, the My day sheet agrees
    await page.getByRole("button", { name: "New chat" }).click();
    await page.getByRole("button", { name: "My day", exact: true }).click();
    const sheet = page.getByRole("dialog", { name: "My day" });
    await expect(sheet.getByText("1 in progress")).toBeVisible();
    await expect(sheet.getByText("1 done")).toBeVisible();
  });
});

test.describe("image attach", () => {
  test("attach a PNG, see the thumbnail, send it with the message", async ({ page }) => {
    const requests = await mockChat(page);
    await page.locator('input[type="file"]').setInputFiles({ name: "dot.png", mimeType: "image/png", buffer: PNG_1PX });

    await expect(page.getByRole("img", { name: "dot.png" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Remove dot.png" })).toBeVisible();

    await sendMessage(page, "What is in this picture?");
    expect(await lastReply(page)).toContain("I can see 1 image(s).");
    const sent = requests[0].messages.at(-1)!;
    expect(sent.images).toHaveLength(1);
    expect(sent.images![0].mimeType).toBe("image/png");
    expect(sent.images![0].base64).toBe(PNG_1PX.toString("base64"));
    await expect(page.getByRole("button", { name: "Remove dot.png" })).toHaveCount(0); // composer cleared
    await expect(page.getByRole("log").getByRole("img", { name: "dot.png" })).toBeVisible(); // shown on your message
  });

  test("an image can be sent on its own and removed before sending", async ({ page }) => {
    const requests = await mockChat(page);
    const input = page.locator('input[type="file"]');
    await input.setInputFiles({ name: "a.png", mimeType: "image/png", buffer: PNG_1PX });
    await page.getByRole("button", { name: "Remove a.png" }).click();
    await expect(page.getByRole("button", { name: "Send" })).toBeDisabled();

    await input.setInputFiles({ name: "b.png", mimeType: "image/png", buffer: PNG_1PX });
    await page.getByRole("button", { name: "Send" }).click();
    expect(await lastReply(page)).toContain("I can see 1 image(s).");
    expect(requests[0].messages.at(-1)!.text).toBe("Please look at the attached file(s).");
  });

  test("PDFs and text files are read and sent; Word files get a clear message", async ({ page }) => {
    const requests = await mockChat(page);
    const input = page.locator('input[type="file"]');
    const pdf = Buffer.from("%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n");
    await input.setInputFiles([
      { name: "invoice.pdf", mimeType: "application/pdf", buffer: pdf },
      { name: "sales.csv", mimeType: "text/csv", buffer: Buffer.from("product,units\nTea,340\n") },
    ]);
    await expect(page.getByText("invoice.pdf")).toBeVisible();
    await expect(page.getByText("PDF ·")).toBeVisible();
    await expect(page.getByText("sales.csv")).toBeVisible();

    await input.setInputFiles({ name: "report.docx", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", buffer: Buffer.from("x") });
    await expect(page.getByRole("status")).toContainText("Save it as PDF");

    await sendMessage(page, "What's in these?");
    expect(await lastReply(page)).toContain("I read invoice.pdf (PDF), sales.csv (22 chars).");
    const files = requests[0].messages.at(-1)!.files!;
    expect(files.map((f) => [f.name, f.mimeType])).toEqual([["invoice.pdf", "application/pdf"], ["sales.csv", "text/plain"]]);
    expect(files[0].base64).toBe(pdf.toString("base64"));
    expect(files[1].text).toBe("product,units\nTea,340\n");
    // shown on your message
    await expect(page.getByRole("log").getByText("invoice.pdf", { exact: true })).toBeVisible();

    // a follow-up question re-sends the file, so "what does it say about…" still works
    await sendMessage(page, "And who is it billed to?");
    await expect.poll(() => requests.length).toBe(2);
    const history = requests[1].messages;
    expect(history[0].files?.map((f) => f.name)).toEqual(["invoice.pdf", "sales.csv"]);
    expect(history.at(-1)!.text).toBe("And who is it billed to?");
  });

  test("files can be dropped onto the page", async ({ page }) => {
    await mockChat(page);
    const dataTransfer = await page.evaluateHandle(() => {
      const dt = new DataTransfer();
      dt.items.add(new File(["hello from a dropped file"], "notes.txt", { type: "text/plain" }));
      return dt;
    });
    await page.locator("main section").first().dispatchEvent("dragover", { dataTransfer });
    await page.locator("main section").first().dispatchEvent("drop", { dataTransfer });
    await expect(page.getByText("notes.txt")).toBeVisible();
    await expect(page.getByRole("button", { name: "Remove notes.txt" })).toBeVisible();
  });
});
