// ── Text-to-speech (browser Web Speech API) in Mandarin ────────────────────
// For students who can't read yet: the coach's words are spoken aloud.
// Prefers a Taiwanese Mandarin voice, then any Mandarin one.

const synth = () =>
  typeof window === "undefined" ? null : (window.speechSynthesis ?? null);

export const isSpeechSupported = () => Boolean(synth());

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

/**
 * Speak `text`. By default it queues after whatever is being said; pass
 * `interrupt` to cut that off first (for things the student just asked for).
 * `onEnd` runs once when it finishes, is cut off, or fails.
 */
export const speak = (text, { interrupt = false, rate = 0.95, onEnd } = {}) => {
  const s = synth();
  if (!s || !text?.trim()) {
    onEnd?.();
    return;
  }
  if (interrupt) s.cancel();
  const utterance = new window.SpeechSynthesisUtterance(text);
  const voice = pickVoice();
  if (voice) utterance.voice = voice;
  utterance.lang = voice?.lang ?? "zh-TW";
  utterance.rate = rate;
  activeUtterances.add(utterance);
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    activeUtterances.delete(utterance);
    onEnd?.();
  };
  utterance.addEventListener("end", finish);
  utterance.addEventListener("error", finish);
  s.speak(utterance);
};

/** Stop speaking and drop anything queued. */
export const stopSpeaking = () => synth()?.cancel();
