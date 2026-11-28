/**
 * Init script that replaces SpeechRecognition and speechSynthesis with controllable fakes, so voice-mode
 * states can be driven in a headless browser: window.__voice.recs.at(-1).say("text", isFinal).
 */
export const FAKE_SPEECH = `
  window.__voice = { recs: [], utterances: [] };
  class FakeRec {
    constructor() { this.continuous = false; this.interimResults = false; this.lang = ""; this.maxAlternatives = 1;
      this.onstart = this.onresult = this.onerror = this.onend = null; this.running = false; window.__voice.recs.push(this); }
    start() { if (this.running) throw new DOMException("already started", "InvalidStateError");
      this.running = true; setTimeout(() => this.onstart && this.onstart(), 10); }
    stop() { setTimeout(() => { if (!this.running) return; this.running = false; this.onend && this.onend(); }, 30); }
    abort() { this.running = false; }
    say(text, isFinal) { const r = [{ transcript: text }]; r.isFinal = isFinal; this.onresult && this.onresult({ resultIndex: 0, results: [r] }); }
  }
  window.SpeechRecognition = FakeRec; window.webkitSpeechRecognition = FakeRec;
  const voices = [{ name: "Google US English", lang: "en-US", localService: false, default: true }];
  class FakeUtt { constructor(t) { this.text = t; this.lang = ""; this.voice = null; this.rate = 1; this.pitch = 1; this.volume = 1; this.onstart = this.onend = this.onerror = null; } }
  const synth = {
    speaking: false, pending: false, paused: false, getVoices: () => voices,
    // Each chunk "speaks" for window.__speakMs (default 400 ms).
    speak(u) { if (!u.text.trim()) return; window.__voice.utterances.push(u.text); this.speaking = true;
      setTimeout(() => u.onstart && u.onstart(), 5);
      setTimeout(() => { this.speaking = false; u.onend && u.onend(); }, window.__speakMs || 400); },
    cancel() { this.speaking = false; }, pause() {}, resume() {}, addEventListener() {}, removeEventListener() {},
  };
  Object.defineProperty(window, "speechSynthesis", { value: synth, configurable: true });
  window.SpeechSynthesisUtterance = FakeUtt;
  // No microphone in headless Chrome: hand out a synthetic audio stream (a wobbling tone), so the
  // permission step succeeds and the level meter has something to measure.
  navigator.mediaDevices.getUserMedia = async () => {
    const ctx = new AudioContext();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 2;
    lfo.connect(gain.gain);
    const out = ctx.createMediaStreamDestination();
    osc.connect(gain).connect(out);
    osc.start(); lfo.start();
    return out.stream;
  };
`;
