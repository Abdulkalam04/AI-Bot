// Run:  node scripts/test-gemini.mjs
// Tests your Gemini key + network + the exact request shape the app uses, step by step,
// and tells you which step fails. It never prints your key.
import fs from "node:fs";

function loadEnv() {
  const raw = {};
  for (const f of [".env.local", ".env"]) {
    if (!fs.existsSync(f)) continue;
    for (const line of fs.readFileSync(f, "utf8").split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=(.*)$/);
      if (m && !(m[1] in raw)) raw[m[1]] = m[2];
    }
  }
  return raw;
}
const env = loadEnv();
const rawKey = process.env.GEMINI_API_KEY ?? env.GEMINI_API_KEY ?? "";
const key = rawKey.trim().replace(/^["']|["']$/g, "");
const base = process.env.GEMINI_BASE_URL || "https://generativelanguage.googleapis.com";
const model = process.env.GEMINI_MODEL?.trim() || env.GEMINI_MODEL?.trim() || "gemini-2.5-flash";

const clean = (t) =>
  String(t).replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 260);
const ok = (m) => console.log("  \u2705 " + m);
const bad = (m) => console.log("  \u274C " + m);

console.log("\n1) Key in .env.local / .env");
if (!key) {
  bad("GEMINI_API_KEY is empty or missing. Put it in .env.local as:  GEMINI_API_KEY=AIza...   (no quotes, no spaces)");
  process.exit(1);
}
ok(`found a key (${key.length} characters, starts with "${key.slice(0, 4)}")`);
if (rawKey !== rawKey.trim()) bad("the value has spaces around it. Remove them.");
if (/^["']|["']$/.test(rawKey.trim())) bad("the value is wrapped in quotes. Remove the quotes.");
if (/\s/.test(key)) bad("the key contains a space or line break inside it. Re-copy it from AI Studio.");
if (!/^(AIza|AQ\.)/.test(key)) bad('Gemini API keys normally start with "AIza" or "AQ.". Make sure you copied a Gemini key from https://aistudio.google.com/apikey');
if (process.env.HTTPS_PROXY || process.env.HTTP_PROXY) bad("a proxy is set (HTTPS_PROXY/HTTP_PROXY). A proxy can return its own 400 page.");

async function call(label, method, path, body) {
  let res;
  try {
    res = await fetch(base + path, {
      method,
      headers: { "x-goog-api-key": key, ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (e) {
    bad(`${label}: could not reach Google (${e.cause?.code || e.message}). Check internet / VPN / firewall.`);
    return { ok: false, network: true };
  }
  const ct = res.headers.get("content-type") || "";
  const text = await res.text();
  const isJson = ct.includes("application/json");
  let detail = text;
  if (isJson) {
    try { const j = JSON.parse(text); detail = `${j.error?.status || ""} ${j.error?.message || ""}`.trim() || text; } catch {}
  }
  if (res.ok) ok(`${label}: HTTP ${res.status}`);
  else bad(`${label}: HTTP ${res.status} (${isJson ? "JSON" : "NOT JSON: " + (ct || "no content-type")})\n       -> ${clean(detail)}`);
  return { ok: res.ok, status: res.status, isJson, detail: clean(detail) };
}

const goodTools = [{ functionDeclarations: [
  { name: "create_task", description: "Create a task.", parameters: { type: "OBJECT", properties: { title: { type: "STRING" } }, required: ["title"] } },
  { name: "list_tasks", description: "List tasks." },
  { name: "complete_task", description: "Complete a task.", parameters: { type: "OBJECT", properties: { id: { type: "STRING" } }, required: ["id"] } },
] }];
const oldTools = [{ functionDeclarations: [
  { name: "list_tasks", description: "List tasks.", parameters: { type: "OBJECT", properties: {} } },
] }];
const hello = { contents: [{ role: "user", parts: [{ text: "Say hi in 3 words." }] }] };

console.log("\n2) Key + network (list models)");
const r1 = await call("ListModels", "GET", "/v1beta/models?pageSize=1");
console.log("\n3) Plain message");
const r2 = await call("generateContent (no tools)", "POST", `/v1beta/models/${model}:generateContent`, hello);
console.log("\n4) Message with the app's tools (current shape)");
const r3 = await call("generateContent (app tools)", "POST", `/v1beta/models/${model}:generateContent`, { ...hello, systemInstruction: { parts: [{ text: "You are a helpful assistant." }] }, tools: goodTools });
console.log("\n5) For comparison: the OLD tool shape (empty parameters)");
const r4 = await call("generateContent (old list_tasks shape)", "POST", `/v1beta/models/${model}:generateContent`, { ...hello, tools: oldTools });

console.log("\n--- Verdict ---");
const limited = [r1, r2, r3, r4].find((r) => r.status === 429);
const exitCode = !r1.ok || !r2.ok || !r3.ok ? 1 : 0;
if (limited) {
  // A quota or rate limit says nothing about the request shape, so don't blame the code for it.
  console.log(`Gemini's usage limit was hit (HTTP 429, model ${model}). Free-tier limits reset per minute and per day.`);
  console.log("Wait and run again, or set GEMINI_MODEL to another model (e.g. gemini-3.5-flash-lite, which has its own quota).");
  if (r3.ok) console.log("Before the limit was hit, the app's request shape (with tools) was accepted.");
} else if (!r1.ok) console.log("The problem is your KEY, ACCOUNT, REGION or NETWORK (step 2 failed), not the app code. Read the message above.");
else if (!r2.ok) console.log("Key works but the model call failed (step 3). Read the message above (model name / region).");
else if (!r3.ok) console.log("Plain messages work but the app's tools fail (step 4). The tool declarations are the problem.");
else console.log("Everything the app sends is accepted. If the app still fails, look for the line starting with '[chat] Gemini error:' in the terminal running the dev server.");
if (!limited && r3.ok && r4.ok === false) console.log("(Step 5 failing is the known empty-parameters bug that the updated route.ts already fixes.)");
process.exitCode = limited ? 2 : exitCode;
