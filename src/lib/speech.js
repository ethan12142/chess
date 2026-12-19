// ── Text-to-speech in Mandarin ──────────────────────────────────────────────
// For students who can't read yet: the coach's words are spoken aloud.
//
// With a Google API key, lines are spoken by Gemini TTS, which sounds like a
// person rather than a screen reader. Without a key, or when a request fails
// or is too slow, the browser's own voice (Web Speech API) says the line
// instead, preferring a Taiwanese Mandarin voice, then any Mandarin one.

import { getGoogleApiKey } from "@/hooks/use-ai-chat";

const synth = () =>
  typeof window === "undefined" ? null : (window.speechSynthesis ?? null);

const audioContextClass = () =>
  typeof window === "undefined"
    ? null
    : (window.AudioContext ?? window.webkitAudioContext ?? null);

const canPlayAudio = () => Boolean(audioContextClass());

export const isSpeechSupported = () => Boolean(synth()) || canPlayAudio();

// ── Natural voice (Gemini TTS) ──────────────────────────────────────────────

export const NATURAL_TTS_MODEL = "gemini-3.8-flash-tts";
// A warm, clear voice. The model has no developer-instruction slot, and a
// style sentence in the prompt gets read aloud, so only the line itself is sent.
export const NATURAL_TTS_VOICE = "Kore";
/** Past this, the line is said in the browser voice rather than wait longer. */
const NATURAL_TIMEOUT_MS = 8000;
const CACHE_LIMIT = 60;

/** Wraps raw 16-bit mono PCM (what older TTS models return) in a WAV header. */
const pcmToWav = (pcm, sampleRate = 24000) => {
  const header = new ArrayBuffer(44);
  const view = new DataView(header);
  const ascii = (offset, text) =>
    [...text].forEach((c, index) =>
      view.setUint8(offset + index, c.charCodeAt(0)),
    );
  ascii(0, "RIFF");
  view.setUint32(4, 36 + pcm.length, true);
  ascii(8, "WAVE");
  ascii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  ascii(36, "data");
  view.setUint32(40, pcm.length, true);
  return new Blob([header, pcm], { type: "audio/wav" });
};

const base64ToBytes = (base64) => {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
};

/** Turns a TTS response's inline audio into a playable blob. */
export const audioBlobFromInlineData = ({ data, mimeType = "" }) => {
  const bytes = base64ToBytes(data);
  const isWav =
    bytes.length > 12 &&
    String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" &&
    String.fromCharCode(...bytes.slice(8, 12)) === "WAVE";
  if (isWav) return new Blob([bytes], { type: "audio/wav" });
  const rate = Number(/rate=(\d+)/.exec(mimeType)?.[1]) || 24000;
  return pcmToWav(bytes, rate);
};

/** Fetches a line from Gemini TTS; resolves to a WAV blob. */
const fetchNaturalAudio = async (text, apiKey) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), NATURAL_TIMEOUT_MS);
  try {
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${NATURAL_TTS_MODEL}:generateContent`,
      {
        method: "POST",
        signal: controller.signal,
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify({
          contents: [{ parts: [{ text }] }],
          generationConfig: {
            responseModalities: ["AUDIO"],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName: NATURAL_TTS_VOICE },
              },
            },
          },
        }),
      },
    );
    if (!response.ok) throw new Error(`TTS HTTP ${response.status}`);
    const json = await response.json();
    const inline = json.candidates?.[0]?.content?.parts?.find(
      (part) => part.inlineData?.data,
    )?.inlineData;
    if (!inline) throw new Error("TTS response had no audio");
    return audioBlobFromInlineData(inline);
  } finally {
    clearTimeout(timer);
  }
};

// Coaching lines repeat a lot ("輪到你了。"), so each is fetched once.
const audioCache = new Map();

const naturalAudioFor = (text) => {
  const apiKey = canPlayAudio() ? getGoogleApiKey() : "";
  if (!apiKey) return null;
  const cached = audioCache.get(text);
  if (cached) {
    // Re-insert to mark it as recently used.
    audioCache.delete(text);
    audioCache.set(text, cached);
    return cached;
  }
  const pending = fetchNaturalAudio(text, apiKey);
  audioCache.set(text, pending);
  // A failed request isn't kept, so the next try asks again.
  pending.catch(() => audioCache.delete(text));
  while (audioCache.size > CACHE_LIMIT) {
    audioCache.delete(audioCache.keys().next().value);
  }
  return pending;
};

// ── Playing it (Web Audio) ──────────────────────────────────────────────────
// Safari, and every browser on iPhone/iPad, only let a page start sound inside
// a tap or key press. The coach's lines arrive seconds after the move, so an
// <audio> element started then is blocked. A Web Audio context resumed once
// inside a tap stays allowed for the rest of the visit, so the first tap or
// key press anywhere on the page unlocks it.

let audioContext = null;

const getAudioContext = () => {
  if (!audioContext) {
    const AudioContextClass = audioContextClass();
    if (AudioContextClass) audioContext = new AudioContextClass();
  }
  return audioContext;
};

const unlockAudio = () => {
  const context = getAudioContext();
  if (!context || context.state === "running") return;
  context.resume().catch(() => {});
  // Older iOS also needs a sound started inside the tap: a silent sample.
  const source = context.createBufferSource();
  source.buffer = context.createBuffer(1, 1, 22050);
  source.connect(context.destination);
  source.start(0);
};

if (canPlayAudio()) {
  for (const type of ["pointerdown", "touchend", "keydown"]) {
    window.addEventListener(type, unlockAudio, {
      capture: true,
      passive: true,
    });
  }
  // On iOS, play through the ring/silent switch, as a video would.
  if (navigator.audioSession) navigator.audioSession.type = "playback";
}

/** Resolves to a running context, or throws if the browser still blocks sound. */
const runningAudioContext = async () => {
  const context = getAudioContext();
  if (!context) throw new Error("Web Audio unavailable");
  if (context.state !== "running") {
    // Chrome allows this after any earlier click; Safari may never settle.
    await Promise.race([
      context.resume().catch(() => {}),
      new Promise((resolve) => setTimeout(resolve, 300)),
    ]);
  }
  if (context.state !== "running") {
    throw new Error(`audio is ${context.state}: no tap on the page yet`);
  }
  return context;
};

// ── Browser voice (Web Speech API) fallback ─────────────────────────────────

const VOICE_PREFERENCE = [
  (v) => v.lang === "zh-TW",
  (v) => /zh[-_]TW|cmn[-_]TW/i.test(v.lang),
  (v) => /^zh[-_]?(CN|Hans)?$/i.test(v.lang) || /^cmn/i.test(v.lang),
  (v) => /^zh/i.test(v.lang) && !/HK|yue/i.test(v.lang),
];

/** The best available Mandarin voice, or null (the browser then picks one for the lang). */
const pickVoice = () => {
  const voices = synth()?.getVoices() ?? [];
  for (const matches of VOICE_PREFERENCE) {
    const candidates = voices.filter(matches);
    // Higher-quality voices on macOS/Chrome are usually not "local default".
    const voice =
      candidates.find((v) =>
        /Google|Premium|Enhanced|Mei-?Jia|美佳/i.test(v.name),
      ) ?? candidates[0];
    if (voice) return voice;
  }
  return null;
};

// Voices load asynchronously in Chrome; touching getVoices() early starts it.
if (synth()) {
  synth().getVoices();
  synth().addEventListener?.("voiceschanged", () => synth().getVoices());
}

// Chrome can garbage-collect an utterance mid-speech and never fire its end
// event; holding the ones in flight here prevents that.
const activeUtterances = new Set();

const speakWithBrowser = (text, rate, onDone) => {
  const s = synth();
  if (!s) {
    onDone();
    return;
  }
  const utterance = new window.SpeechSynthesisUtterance(text);
  const voice = pickVoice();
  if (voice) utterance.voice = voice;
  utterance.lang = voice?.lang ?? "zh-TW";
  utterance.rate = rate;
  activeUtterances.add(utterance);
  const finish = () => {
    activeUtterances.delete(utterance);
    onDone();
  };
  utterance.addEventListener("end", finish);
  utterance.addEventListener("error", finish);
  s.speak(utterance);
};

// ── Queue ───────────────────────────────────────────────────────────────────
// Lines play one after another. Each line's audio is requested as soon as it
// is queued, so the next one is usually ready when the current one ends.

const queue = [];
let current = null; // { item, stop }

const finishItem = (item) => {
  if (item.done) return;
  item.done = true;
  item.onEnd?.();
};

const playNext = () => {
  if (current || queue.length === 0) return;
  const item = queue.shift();
  let stopped = false;
  let source = null;
  const done = () => {
    if (current?.item !== item) return;
    current = null;
    finishItem(item);
    playNext();
  };
  const fallback = () => {
    if (stopped) return;
    speakWithBrowser(item.text, item.rate, done);
  };
  current = {
    item,
    stop: () => {
      stopped = true;
      if (source) {
        source.onended = null;
        source.stop();
      }
    },
  };

  if (!item.natural) {
    fallback();
    return;
  }
  const playNatural = async () => {
    const blob = await item.natural;
    const context = await runningAudioContext();
    const buffer = await context.decodeAudioData(await blob.arrayBuffer());
    if (stopped) return;
    source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(context.destination);
    source.onended = done;
    source.start();
  };
  // A failed request, a timeout, or sound still being blocked.
  playNatural().catch((error) => {
    source = null;
    if (stopped) return;
    console.warn("[speech] 自然語音失敗，改用瀏覽器語音：", error);
    fallback();
  });
};

/**
 * Speak `text`. By default it queues after whatever is being said; pass
 * `interrupt` to cut that off first (for things the student just asked for).
 * `onEnd` runs once when it finishes, is cut off, or fails.
 */
export const speak = (text, { interrupt = false, rate = 0.95, onEnd } = {}) => {
  if (!isSpeechSupported() || !text?.trim()) {
    onEnd?.();
    return;
  }
  if (interrupt) stopSpeaking();
  queue.push({
    text,
    rate,
    onEnd,
    natural: naturalAudioFor(text),
    done: false,
  });
  playNext();
};

/** Stop speaking and drop anything queued. */
export const stopSpeaking = () => {
  const dropped = queue.splice(0);
  if (current) {
    const { item, stop } = current;
    current = null;
    stop();
    finishItem(item);
  }
  synth()?.cancel();
  dropped.forEach(finishItem);
};
