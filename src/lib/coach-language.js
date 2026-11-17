/**
 * Which language the AI coach answers in. Chess notation (SAN moves like
 * Nf3, evaluations like +0.8) stays standard in every language — it's what
 * the board, the engine and every chess site use.
 */

export const COACH_LANGUAGE_KEY = "chess-coach-language";

export const COACH_LANGUAGES = [
  { value: "zh-TW", label: "繁體中文" },
  { value: "en", label: "English" },
];

const INSTRUCTIONS = {
  "zh-TW":
    "Always reply in Traditional Chinese (繁體中文, Taiwan usage), in words a young student understands. Keep chess moves in standard algebraic notation (e.g. Nf3, exd5, O-O) and evaluations as numbers (e.g. +0.8); you may name pieces in Chinese (王、后、車、象、馬、兵).",
  en: "Always reply in English.",
};

/** The saved coach language, defaulting to Traditional Chinese. */
export const getCoachLanguage = () => {
  try {
    const saved = localStorage.getItem(COACH_LANGUAGE_KEY);
    return INSTRUCTIONS[saved] ? saved : "zh-TW";
  } catch {
    return "zh-TW";
  }
};

/**
 * The prompt line telling the model which language to answer in.
 * @param {string} [language] defaults to the saved setting
 */
export const languageInstruction = (language = getCoachLanguage()) =>
  INSTRUCTIONS[language] ?? INSTRUCTIONS["zh-TW"];
