import type { Page, Route } from "@playwright/test";

/**
 * A fake /api/chat for end-to-end tests. It speaks the real wire format (NDJSON lines of
 * {"type":"text"} / {"type":"tool_call"} / {"type":"error"}) and plays a tiny assistant that uses
 * the same tools as Gemini (create_task, list_tasks, complete_task), so the client's tool loop runs for real.
 */

export type ApiMessage = {
  role: "user" | "assistant" | "model";
  text?: string;
  images?: Array<{ base64: string; mimeType: string }>;
  files?: Array<{ name: string; mimeType: string; base64?: string; text?: string }>;
  functionCall?: { name: string; args?: Record<string, unknown>; id?: string };
  functionResponse?: { name: string; response: Record<string, unknown>; id?: string };
};
export type ChatBody = {
  messages: ApiMessage[];
  persona?: string;
  customInstructions?: string;
  context?: { label: string; iso: string };
  resolvedContext?: { label: string; start: string; end: string };
  timeZone?: string;
};
type Event =
  | { type: "text"; text: string }
  | { type: "tool_call"; name: string; args: Record<string, unknown>; id?: string }
  | { type: "error"; message: string };
export type MockReply = Event[] | { status: number; json: unknown };

const text = (...pieces: string[]): Event[] => pieces.map((t) => ({ type: "text", text: t }));
let callSeq = 0;
const call = (name: string, args: Record<string, unknown> = {}): Event => ({ type: "tool_call", name, args, id: `call_${++callSeq}` });

/** The most recent thing the user actually typed or said. */
export function lastUserText(body: ChatBody): string {
  for (let i = body.messages.length - 1; i >= 0; i--) {
    const m = body.messages[i];
    if (m.role === "user" && typeof m.text === "string") return m.text;
  }
  return "";
}

/** Function results the client sent back in this request (after the last model turn). */
function trailingResults(body: ChatBody) {
  const results: NonNullable<ApiMessage["functionResponse"]>[] = [];
  for (let i = body.messages.length - 1; i >= 0 && body.messages[i].functionResponse; i--) {
    results.unshift(body.messages[i].functionResponse!);
  }
  return results;
}

type Task = { id: string; title: string; status: string };

/** The default fake assistant. */
export function fakeAssistant(body: ChatBody): MockReply {
  const said = lastUserText(body);
  const lower = said.toLowerCase();
  const results = trailingResults(body);

  // ---- second round: the client has run our tool calls and sent the results ----
  if (results.length) {
    const first = results[0];
    if (first.name === "create_task") {
      const titles = results.map((r) => (r.response.task as Task | undefined)?.title).filter(Boolean);
      return text("Done! ", `I added ${titles.map((t) => `"${t}"`).join(" and ")} to My day.`);
    }
    if (first.name === "list_tasks") {
      const tasks = (first.response.tasks as Task[]) ?? [];
      const completeMatch = /(?:complete|mark)\s+(.+?)(?:\s+as done)?$/i.exec(said);
      if (completeMatch) {
        const wanted = completeMatch[1].trim().toLowerCase();
        const task = tasks.find((t) => t.title.toLowerCase() === wanted);
        if (!task) return text(`I couldn't find "${completeMatch[1]}" in My day.`);
        return [call("complete_task", { id: task.id })];
      }
      if (!tasks.length) return text("Your day is empty.");
      return text("Here's your day:\n\n", ...tasks.map((t) => `- ${t.title} (${t.status === "done" ? "done" : "to do"})\n`));
    }
    if (first.name === "complete_task") {
      const task = first.response.task as Task | undefined;
      return text(first.response.success ? `Nice work, "${task?.title}" is done.` : "That task wasn't found.");
    }
  }

  // ---- first round: decide what to do ----
  const add = /^add\s+(.+?)(?:\s+to my day)?\.?$/i.exec(said);
  if (add) {
    const items = add[1].split(/\s*(?:,|\band\b)\s*/i).map((s) => s.replace(/^['"]|['"]$/g, "").trim()).filter(Boolean);
    return [{ type: "text", text: "Sure, adding those now.\n\n" }, ...items.map((title) => call("create_task", { title }))];
  }
  if (/what'?s on my (day|list)|list my tasks/.test(lower) || /^(complete|mark)\b/.test(lower)) {
    return [call("list_tasks")];
  }
  const lastFiles = body.messages.at(-1)?.files;
  if (lastFiles?.length) {
    return text("I read ", lastFiles.map((f) => `${f.name} (${f.mimeType === "application/pdf" ? "PDF" : `${f.text?.length ?? 0} chars`})`).join(", "), ".");
  }
    if (body.messages.at(-1)?.images?.length) {
    return text("I can see ", `${body.messages.at(-1)!.images!.length} image(s).`);
  }
  // Plain chat: stream a few chunks.
  return text("Hello ", "from the ", "mock assistant. ", `You said: ${said}`);
}

/**
 * Routes /api/chat to `handler` (default: fakeAssistant). Returns the list of request bodies,
 * so tests can assert on what the app sent.
 */
export async function mockChat(
  page: Page,
  handler: (body: ChatBody, index: number) => MockReply | Promise<MockReply> = fakeAssistant
) {
  const requests: ChatBody[] = [];
  await page.route("**/api/chat", async (route: Route) => {
    const body = route.request().postDataJSON() as ChatBody;
    requests.push(body);
    const reply = await handler(body, requests.length - 1);
    if (!Array.isArray(reply)) {
      await route.fulfill({ status: reply.status, contentType: "application/json", body: JSON.stringify(reply.json) });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/x-ndjson; charset=utf-8",
      body: reply.map((event) => JSON.stringify(event) + "\n").join(""),
    });
  });
  return requests;
}
