// Run: npm run test:voice
// Unit-style checks for the voice logic, using fake browser APIs and a manual clock,
// because a real microphone and speech engine can't be driven from a terminal.
import assert from "node:assert/strict";
import {
  DictationController,
  recognitionError,
  microphoneError,
} from "../lib/voice/dictationController.ts";
import { SpeechController, pickVoice, splitIntoChunks, MAX_CHUNK_CHARS } from "../lib/voice/speechController.ts";
import { extractCompleteSentences, toSpeakable } from "../lib/speechText.ts";
import { VOICE_LANGUAGES } from "../lib/voice/languages.ts";

let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (error) {
    console.error(`  ✗ ${name}`);
    throw error;
  }
}

// ---------- manual clock ----------
function makeClock() {
  let now = 0;
  let seq = 0;
  const timers = new Map();
  const clock = {
    now: () => now,
    setTimeout: (fn, ms) => {
      const id = ++seq;
      timers.set(id, { at: now + ms, fn, every: 0 });
      return id;
    },
    setInterval: (fn, ms) => {
      const id = ++seq;
      timers.set(id, { at: now + ms, fn, every: ms });
      return id;
    },
    clearTimeout: (id) => timers.delete(id),
    clearInterval: (id) => timers.delete(id),
    /** Advance time, firing timers in order. */
    advance(ms) {
      const end = now + ms;
      for (;;) {
        let nextId = null;
        let next = null;
        for (const [id, t] of timers) if (t.at <= end && (!next || t.at < next.at)) { next = t; nextId = id; }
        if (!next) break;
        now = next.at;
        if (next.every) next.at += next.every;
        else timers.delete(nextId);
        next.fn();
      }
      now = end;
    },
    pending: () => timers.size,
  };
  return clock;
}
const flush = () => new Promise((resolve) => setImmediate(resolve));

// ---------- fake SpeechRecognition ----------
function makeRecognition() {
  const instances = [];
  class FakeRecognition {
    constructor() {
      this.continuous = false;
      this.interimResults = false;
      this.lang = "";
      this.maxAlternatives = 1;
      this.onstart = this.onresult = this.onerror = this.onend = null;
      this.running = false;
      this.startCalls = 0;
      this.stopCalls = 0;
      this.aborted = false;
      instances.push(this);
    }
    start() {
      if (this.running) throw Object.assign(new Error("already started"), { name: "InvalidStateError" });
      this.startCalls++;
      this.running = true;
      this.onstart?.();
    }
    stop() { this.stopCalls++; }
    abort() { this.aborted = true; this.running = false; }
    // test helpers
    say(text, isFinal) {
      const result = Object.assign([{ transcript: text }], { isFinal });
      this.onresult?.({ resultIndex: 0, results: [result] });
    }
    fail(code) { this.onerror?.({ error: code }); }
    end() { this.running = false; this.onend?.(); }
  }
  return { FakeRecognition, instances };
}

function makeDictation({ micError = null, recognition = true } = {}) {
  const clock = makeClock();
  const { FakeRecognition, instances } = makeRecognition();
  const events = { errors: [], utterances: [], ends: [], transcripts: [] };
  let micRequests = 0;
  const controller = new DictationController(
    {
      Recognition: recognition ? FakeRecognition : null,
      requestMicrophone: async () => {
        micRequests++;
        if (micError) throw micError;
      },
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      now: clock.now,
    },
    {
      onError: (e) => events.errors.push(e),
      onUtterance: (t) => events.utterances.push(t),
      onSessionEnd: (r, t) => events.ends.push([r, t]),
      onTranscript: (t, interim) => events.transcripts.push([t, interim]),
    }
  );
  return { clock, instances, events, controller, micRequests: () => micRequests };
}

console.log("\nSpeech recognition (STT)");

await test("every error code has its own clear message; network is not 'microphone blocked'", () => {
  const codes = ["not-allowed", "service-not-allowed", "audio-capture", "network", "no-speech", "language-not-supported"];
  const messages = codes.map((c) => recognitionError(c, "kn-IN").message);
  assert.equal(new Set(messages).size, codes.length, "messages must differ");
  assert.match(recognitionError("not-allowed", "").message, /blocked/i);
  assert.doesNotMatch(recognitionError("network", "").message, /blocked/i);
  assert.match(recognitionError("network", "").message, /internet|connection/i);
  assert.match(recognitionError("language-not-supported", "kn-IN").message, /Kannada/);
  assert.equal(recognitionError("aborted", "").message, "", "aborted is silent");
  assert.equal(recognitionError("not-allowed", "").fatal, true);
  assert.equal(recognitionError("network", "").fatal, false);
  assert.equal(recognitionError("no-speech", "").fatal, false);
});

await test("getUserMedia failures map to clear messages", () => {
  assert.equal(microphoneError({ name: "NotAllowedError" }).code, "not-allowed");
  assert.equal(microphoneError({ name: "NotFoundError" }).code, "audio-capture");
  assert.equal(microphoneError({ name: "NotReadableError" }).code, "in-use");
  assert.equal(microphoneError({ name: "SecurityError" }).code, "insecure");
});

await test("asks for microphone permission before creating a recogniser", async () => {
  const d = makeDictation();
  const started = d.controller.start("en-US", "conversation");
  assert.equal(d.controller.getState().status, "requesting");
  assert.equal(d.instances.length, 0, "no recogniser until permission is granted");
  await started;
  assert.equal(d.micRequests(), 1);
  assert.equal(d.instances.length, 1);
  assert.equal(d.instances[0].lang, "en-US");
  assert.equal(d.controller.getState().status, "listening");
});

await test("permission denied: clear error, no recogniser, session over", async () => {
  const d = makeDictation({ micError: { name: "NotAllowedError" } });
  assert.equal(await d.controller.start("en-US", "conversation"), false);
  assert.equal(d.instances.length, 0);
  assert.equal(d.events.errors[0].code, "not-allowed");
  assert.deepEqual(d.events.ends, [["error", ""]]);
  assert.equal(d.controller.active, false);
});

await test("unsupported browser: clear error, typing still possible", async () => {
  const d = makeDictation({ recognition: false });
  assert.equal(d.controller.supported, false);
  assert.equal(await d.controller.start("en-US", "dictation"), false);
  assert.equal(d.events.errors[0].code, "unsupported");
  assert.match(d.events.errors[0].message, /keep typing/);
});

await test("a second start() while running is ignored (no double start)", async () => {
  const d = makeDictation();
  const first = d.controller.start("en-US", "conversation");
  const second = await d.controller.start("en-US", "conversation");
  await first;
  assert.equal(second, false);
  assert.equal(d.instances.length, 1);
  assert.equal(d.instances[0].startCalls, 1);
});

await test("Chrome ending after silence restarts with a NEW instance, after the old one ended", async () => {
  const d = makeDictation();
  await d.controller.start("hi-IN", "conversation");
  d.clock.advance(5000);
  d.instances[0].fail("no-speech");
  d.instances[0].end();
  assert.equal(d.instances.length, 1, "restart waits for the back-off");
  d.clock.advance(200);
  assert.equal(d.instances.length, 2);
  assert.equal(d.instances[1].lang, "hi-IN", "restart keeps the language");
  assert.ok(d.instances.every((r) => r.startCalls === 1), "start() never called twice on one instance");
  assert.equal(d.events.errors.length, 0, "no-speech is silent");
});

await test("instant failures stop after 3 tries (no infinite loop)", async () => {
  const d = makeDictation();
  await d.controller.start("en-US", "conversation");
  for (let i = 0; i < 10 && d.controller.active; i++) {
    d.instances.at(-1).end(); // ends immediately after starting, every time
    const count = d.instances.length;
    for (let t = 0; t < 3000 && d.instances.length === count && d.controller.active; t += 10) d.clock.advance(10);
  }
  assert.equal(d.controller.active, false);
  assert.ok(d.instances.length <= 3, `created ${d.instances.length} recognisers`);
  assert.equal(d.events.errors.at(-1).code, "keeps-stopping");
});

await test("repeated network errors give up with the network message", async () => {
  const d = makeDictation();
  await d.controller.start("en-US", "dictation");
  for (let i = 0; i < 10 && d.controller.active; i++) {
    d.clock.advance(1500);
    d.instances.at(-1).fail("network");
    d.instances.at(-1).end();
    d.clock.advance(2000);
  }
  assert.equal(d.controller.active, false);
  assert.equal(d.events.errors.at(-1).code, "network");
  assert.match(d.events.errors.at(-1).message, /internet/);
});

await test("fatal errors (not-allowed, language-not-supported) end at once, no retry", async () => {
  for (const code of ["not-allowed", "audio-capture", "language-not-supported"]) {
    const d = makeDictation();
    await d.controller.start("kn-IN", "conversation");
    d.instances[0].fail(code);
    d.instances[0].end();
    d.clock.advance(10_000);
    assert.equal(d.instances.length, 1, `${code} must not restart`);
    assert.equal(d.events.errors[0].code, code);
  }
});

await test("conversation: speech then a pause delivers the utterance once", async () => {
  const d = makeDictation();
  await d.controller.start("en-US", "conversation");
  d.instances[0].say("what's on my", false);
  assert.equal(d.controller.getState().interim, "what's on my", "live transcript while speaking");
  d.clock.advance(1000);
  d.instances[0].say("what's on my list today", true);
  assert.equal(d.controller.getState().transcript, "what's on my list today");
  d.clock.advance(1800); // pause
  assert.equal(d.instances[0].stopCalls, 1, "recogniser asked to stop");
  d.instances[0].end();
  assert.deepEqual(d.events.utterances, ["what's on my list today"]);
  assert.deepEqual(d.events.ends, [["utterance", "what's on my list today"]]);
  assert.equal(d.controller.getState().status, "idle");
});

await test("stop() delivers immediately; a browser that never fires 'end' is handled", async () => {
  const d = makeDictation();
  await d.controller.start("en-US", "conversation");
  d.instances[0].say("hello there", false);
  d.controller.stop();
  d.clock.advance(1500); // no 'end' event ever
  assert.deepEqual(d.events.utterances, ["hello there"], "interim words are kept");
});

await test("cancel() during the permission prompt: nothing starts afterwards", async () => {
  const d = makeDictation();
  const pending = d.controller.start("en-US", "conversation");
  d.controller.cancel();
  await pending;
  await flush();
  assert.equal(d.instances.length, 0);
  assert.equal(d.events.ends.length, 0);
});

await test("cancel() while listening: late events from the old recogniser are ignored", async () => {
  const d = makeDictation();
  await d.controller.start("en-US", "dictation");
  const old = d.instances[0];
  d.controller.cancel();
  assert.equal(old.aborted, true);
  old.say("late words", true);
  old.end();
  assert.equal(d.events.transcripts.length, 0);
  assert.equal(d.instances.length, 1, "no restart after cancel");
});

await test("silence for the whole idle time ends the session as 'idle'", async () => {
  const d = makeDictation();
  await d.controller.start("en-US", "conversation");
  for (let t = 0; t < 70_000; t += 7000) {
    d.clock.advance(7000);
    if (d.controller.active && d.instances.at(-1).running) {
      d.instances.at(-1).fail("no-speech");
      d.instances.at(-1).end();
    }
  }
  assert.equal(d.controller.active, false);
  assert.equal(d.events.ends.at(-1)[0], "idle");
  assert.equal(d.controller.getState().error?.code, "no-speech");
});

console.log("\nSpoken replies (TTS)");

const VOICES = [
  { name: "Microsoft David - English (United States)", lang: "en-US", localService: true, default: true },
  { name: "Google US English", lang: "en-US", localService: false, default: false },
  { name: "Google UK English Female", lang: "en-GB", localService: false, default: false },
  { name: "Google हिन्दी", lang: "hi-IN", localService: false, default: false },
  { name: "Microsoft Heera - English (India)", lang: "en_IN", localService: true, default: false },
];

function makeSpeech({ voices = VOICES, voicesLate = false, keepAlive = false } = {}) {
  const clock = makeClock();
  let available = voicesLate ? [] : voices;
  let voicesListener = null;
  const calls = { cancel: 0, pause: 0, resume: 0 };
  const synth = {
    speaking: false,
    pending: false,
    paused: false,
    getVoices: () => available,
    speak(u) { this.speaking = true; synth.queue.push(u); },
    cancel() { calls.cancel++; this.speaking = false; },
    pause() { calls.pause++; },
    resume() { calls.resume++; },
    queue: [],
  };
  const events = { idle: 0, noVoice: [] };
  const controller = new SpeechController(
    {
      synth,
      createUtterance: (text) => ({ text, lang: "", voice: null, rate: 1, pitch: 1, volume: 1, onstart: null, onend: null, onerror: null }),
      onVoicesChanged: (fn) => { voicesListener = fn; return () => {}; },
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      setInterval: clock.setInterval,
      clearInterval: clock.clearInterval,
      now: clock.now,
      needsKeepAlive: keepAlive,
    },
    { onIdle: () => events.idle++, onNoVoice: (lang) => events.noVoice.push(lang) }
  );
  const finishCurrent = () => {
    const u = synth.queue.at(-1);
    synth.speaking = false;
    u.onend?.();
  };
  return {
    clock, synth, calls, events, controller, finishCurrent,
    loadVoices: () => { available = voices; voicesListener?.(); },
  };
}

await test("best voice: exact locale, prefers Google/natural; base-language fallback; none for Kannada", () => {
  assert.equal(pickVoice(VOICES, "en-US").name, "Google US English");
  assert.equal(pickVoice(VOICES, "hi-IN").name, "Google हिन्दी");
  assert.equal(pickVoice(VOICES, "en-IN").name, "Microsoft Heera - English (India)", "en_IN underscore form matches");
  assert.equal(pickVoice(VOICES, "en-AU").lang.startsWith("en"), true, "same-language fallback");
  assert.equal(pickVoice(VOICES, "kn-IN"), null);
});

await test("long text is split into short chunks (Chrome ~15 s cut-off)", () => {
  const long = "This is a long sentence about many things, including tasks, plans, ideas and much more, " .repeat(6) + "The end.";
  const chunks = splitIntoChunks(long);
  assert.ok(chunks.length > 3);
  assert.ok(chunks.every((c) => c.length <= MAX_CHUNK_CHARS + 1), "every chunk is short");
  assert.equal(chunks.join(" ").replace(/\s+/g, " "), long.replace(/\s+/g, " ").trim(), "no words lost");
  assert.deepEqual(splitIntoChunks("नमस्ते। आप कैसे हैं? ठीक है।"), ["नमस्ते।", "आप कैसे हैं?", "ठीक है।"], "Hindi danda");
});

await test("chunks are spoken one at a time, in order, with the chosen voice and language", () => {
  const s = makeSpeech();
  s.controller.speak("First sentence. Second sentence. Third one.", "hi-IN");
  assert.equal(s.synth.queue.length, 1, "only one utterance handed to the browser at a time");
  assert.equal(s.synth.queue[0].lang, "hi-IN");
  assert.equal(s.synth.queue[0].voice.name, "Google हिन्दी");
  s.finishCurrent();
  s.finishCurrent();
  s.finishCurrent();
  assert.deepEqual(s.synth.queue.map((u) => u.text), ["First sentence.", "Second sentence.", "Third one."]);
  assert.equal(s.controller.getState().speaking, false);
  assert.equal(s.events.idle, 1, "onIdle once when the queue drains");
});

await test("voices that load late: speech waits for them, then uses the right voice", () => {
  const s = makeSpeech({ voicesLate: true });
  s.controller.speak("नमस्ते।", "hi-IN");
  assert.equal(s.synth.queue.length, 0, "waits instead of speaking with no voice");
  s.clock.advance(300);
  s.loadVoices();
  assert.equal(s.synth.queue.length, 1);
  assert.equal(s.synth.queue[0].voice.name, "Google हिन्दी");
});

await test("voices never load: speaks anyway after 1.5 s (with the language set)", () => {
  const s = makeSpeech({ voicesLate: true });
  s.controller.speak("Hello.", "en-US");
  s.clock.advance(1600);
  assert.equal(s.synth.queue.length, 1);
  assert.equal(s.synth.queue[0].lang, "en-US");
});

await test("cancel (user interrupts): queue dropped, late events ignored, no onIdle", () => {
  const s = makeSpeech();
  s.controller.speak("One. Two. Three.", "en-US");
  const first = s.synth.queue[0];
  s.controller.cancel();
  assert.equal(s.calls.cancel, 1);
  assert.equal(s.controller.getState().speaking, false);
  first.onend?.(); // Chrome fires 'end'/'interrupted' for the cancelled utterance
  s.clock.advance(5000);
  assert.equal(s.synth.queue.length, 1, "nothing else spoken");
  assert.equal(s.events.idle, 0);
  assert.equal(s.controller.isBusy(), false);
});

await test("speaking right after cancel is delayed a moment (Chrome drops it otherwise)", () => {
  const s = makeSpeech();
  s.controller.speak("Old.", "en-US");
  s.controller.cancel();
  s.controller.speak("New reply.", "en-US");
  assert.equal(s.synth.queue.length, 1, "not yet");
  s.clock.advance(150);
  assert.equal(s.synth.queue.at(-1).text, "New reply.");
});

await test("no voice for the language (Kannada): not read in a wrong voice; reported once", () => {
  const s = makeSpeech();
  s.controller.speak("ನಮಸ್ಕಾರ. ಹೇಗಿದ್ದೀರಿ?", "kn-IN");
  s.controller.speak("ಇನ್ನೊಂದು.", "kn-IN");
  assert.equal(s.synth.queue.length, 0);
  assert.deepEqual(s.events.noVoice, ["kn-IN"]);
  assert.equal(s.controller.getState().speaking, false);
});

await test("watchdog: an utterance that never ends doesn't block the queue", () => {
  const lost = makeSpeech();
  lost.controller.speak("Lost end event. Next sentence.", "en-US");
  lost.synth.speaking = false; // finished, but 'end' never fired (Chrome GC bug)
  lost.clock.advance(8100);
  assert.equal(lost.synth.queue.at(-1).text, "Next sentence.");

  const stuck = makeSpeech();
  stuck.controller.speak("Stuck sentence. Next sentence.", "en-US"); // synth.speaking stays true forever
  stuck.clock.advance(15_000);
  assert.equal(stuck.synth.queue.length, 1, "still giving it a chance");
  stuck.clock.advance(1_100);
  assert.equal(stuck.synth.queue.at(-1).text, "Next sentence.", "gives up after 16 s");
  assert.ok(stuck.calls.cancel >= 1);
});

await test("watchdog extends while the browser is still speaking (slow voice isn't cut off)", () => {
  const s = makeSpeech();
  s.controller.speak("Slow sentence. Next.", "en-US");
  s.synth.speaking = true; // still talking when the first budget runs out
  s.clock.advance(8500);
  assert.equal(s.synth.queue.length, 1, "not skipped while speaking");
  s.synth.speaking = false;
  s.clock.advance(4500);
  assert.equal(s.synth.queue.at(-1).text, "Next.");
});

await test("keep-alive pause/resume runs only for online voices on desktop Chrome", () => {
  const longChunk = "This chunk is long enough to take more than ten seconds to read out loud with a typical online voice, so Chrome would cut it off.";
  const online = makeSpeech({ keepAlive: true });
  online.controller.speak(longChunk, "en-US"); // Google US English is online
  online.synth.speaking = true;
  online.clock.advance(10_500);
  assert.ok(online.calls.pause >= 1 && online.calls.resume >= 1);

  const local = makeSpeech({ keepAlive: true, voices: [VOICES[0]] });
  local.controller.speak(longChunk, "en-US");
  local.synth.speaking = true;
  local.clock.advance(10_500);
  assert.equal(local.calls.pause, 0);
});

console.log("\nSpeech text");

await test("Hindi sentences (danda) are spoken as they stream in", () => {
  const { sentences } = extractCompleteSentences(toSpeakable("**नमस्ते।** आपका दिन कैसा है? ठीक"), 0);
  assert.deepEqual(sentences, ["नमस्ते।", "आपका दिन कैसा है?"]);
});

await test("Settings offers English, Hindi and Kannada", () => {
  const codes = VOICE_LANGUAGES.map((l) => l.value);
  for (const code of ["en-US", "hi-IN", "kn-IN"]) assert.ok(codes.includes(code), code);
});

console.log(`\nAll ${passed} voice checks passed.`);
