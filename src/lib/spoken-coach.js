// ── What the coach says aloud in coached play ──────────────────────────────
// Pure functions turning the coach's state into short spoken Mandarin, in
// two registers: "simple" for a pre-reader (about 5) and the normal one for
// a reader (about 9). Chess notation is turned into words, since a speech
// engine reads "Nf6" as letters.

import { Chess } from "chess.js";

import { PIECE_ZH } from "@/lib/critical-moment";
import { mistakeDirection } from "@/lib/mistake-direction";

const SAN_PATTERN =
  /\b(O-O-O|O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8](?:=[QRBN])?|[a-h][1-8]=[QRBN])([+#]?)/g;

/**
 * One move in SAN as spoken Chinese, e.g. "Nxf7+" → "馬吃 f7，將軍".
 * @param {string} san
 */
export const sanToSpeech = (san) => {
  const match =
    /^(O-O-O|O-O|([KQRBN])?([a-h]?[1-8]?)(x?)([a-h][1-8])(?:=([QRBN]))?)([+#]?)/.exec(
      san?.trim() ?? "",
    );
  if (!match) return san ?? "";
  const [, whole, piece, , capture, to, promotion, suffix] = match;
  let text;
  if (whole === "O-O") text = "王車短易位";
  else if (whole === "O-O-O") text = "王車長易位";
  else {
    const name = PIECE_ZH[(piece ?? "p").toLowerCase()];
    text = `${name}${capture ? "吃" : "走到"} ${to}`;
    if (promotion) text += `，升變成${PIECE_ZH[promotion.toLowerCase()]}`;
  }
  if (suffix === "#") text += "，將死！";
  else if (suffix === "+") text += "，將軍";
  return text;
};

/**
 * Coach text made speakable: SAN moves become words, move numbers and
 * markdown symbols go.
 * @param {string} text
 */
export const speakableText = (text) =>
  String(text ?? "")
    .replaceAll(/\d+\.{1,3}\s*(?=[KQRBNOa-h])/g, "")
    .replaceAll(SAN_PATTERN, (whole) => sanToSpeech(whole))
    .replaceAll(/[*_#>`]+/g, "")
    .replaceAll(/\s+/g, " ")
    .trim();

const VERDICT_SPOKEN = {
  best: "最好的一步",
  good: "好棋",
  inaccuracy: "不太準確的一步",
  mistake: "失誤",
  blunder: "大失誤",
};
const isGood = (verdict) => verdict === "best" || verdict === "good";
const pct = (value) => `${Math.round(value ?? 0)}%`;

/** When a coached turn starts (phase "critical" or "your-turn"). */
export const turnLine = ({ phase, critical, isRetry, simple }) => {
  if (phase === "critical") {
    const onlyMove = critical?.kind === "only-move";
    if (simple) {
      return isRetry
        ? "再想一次。先看看對手想攻擊哪裡。"
        : "停一下！這一步很重要。先看看對手想做什麼，想好了再下。";
    }
    return `${isRetry ? "再想一次。" : "停一下，這步很關鍵。"}${
      onlyMove ? "這裡幾乎只有一步好棋。" : "這裡有一步明顯比較好的棋。"
    }先想對手上一步想做什麼，再找兩個候選著，各算兩三步。`;
  }
  if (phase === "your-turn") {
    if (isRetry) {
      return simple
        ? "再試一次。先看看對手想攻擊哪裡。"
        : "再想一次，這次先找對手的威脅。";
    }
    return simple ? "換你了。" : "";
  }
  return "";
};

/** When the other side is to move and the student moves it by hand. */
export const opponentLine = ({ simple, playerColor }) => {
  const other = playerColor === "white" ? "黑方" : "白方";
  return simple
    ? `換你幫對手，${other}，下一步。`
    : `換你幫對手（${other}）走一步。`;
};

/** A mistake paused the game: offer the take-back. */
export const feedbackLine = ({ moment, simple }) => {
  if (simple) {
    return "哎呀，這步不太好，對手可以抓住機會。要不要收回來再想一次？按左邊的按鈕收回，按右邊的按鈕繼續下。";
  }
  return `${sanToSpeech(moment.san)}，是${VERDICT_SPOKEN[moment.verdict] ?? "不好的一步"}，勝率從 ${pct(moment.winBefore)} 掉到 ${pct(moment.winAfter)}。要不要悔棋重想？左邊的按鈕悔棋，右邊的按鈕繼續下。`;
};

/**
 * What the coach says after a move that mattered (a critical moment or a
 * mistake). After a mistake it points the student's thinking in a direction
 * and does not say the better move; `reveal` adds the answer (the student
 * pressed "看答案").
 */
export const resultLine = ({ moment, simple, reveal = false }) => {
  const best =
    moment.bestSan && moment.bestSan !== moment.san
      ? sanToSpeech(moment.bestSan)
      : null;
  if (isGood(moment.verdict)) {
    if (!moment.critical) return "";
    const hints = moment.hintsUsed ?? 0;
    if (simple) {
      return hints >= 3 ? "對了！記住這一步喔。" : "太棒了！你找到好棋了！";
    }
    return hints >= 3
      ? "照答案走對了，記住這個模式。"
      : hints > 0
        ? "靠提示找到了，很好！"
        : "關鍵時刻自己下對了，太棒了！";
  }
  const answer = reveal && best ? `最好的下法是${best}。` : "";
  if (simple) {
    return `這步不太好。${answer || "想想看，對手下一步想做什麼？"}`;
  }
  const direction = reveal
    ? ""
    : mistakeDirection(moment)
        .map((line) => line.text)
        .join("");
  return `剛剛那步是${VERDICT_SPOKEN[moment.verdict] ?? "不好的一步"}。${answer}${direction}`;
};

/** The game ended. */
export const gameOverLine = ({ game, playerColor, simple }) => {
  const mine = playerColor === "white" ? "w" : "b";
  let outcome;
  if (game.isCheckmate()) outcome = game.turn() === mine ? "loss" : "win";
  else if (game.isDraw() || game.isStalemate()) outcome = "draw";
  else return "這盤結束了。";
  if (simple) {
    return {
      win: "你贏了！好厲害！",
      loss: "這盤輸了沒關係，我們一起看看哪裡可以下得更好。",
      draw: "和棋！你們一樣厲害。",
    }[outcome];
  }
  return `${{ win: "你贏了！", loss: "這盤輸了。", draw: "和棋。" }[outcome]}可以到 Saved Games 的陪練紀錄，復盤這盤的關鍵局面。`;
};

/**
 * Hint number `level` (1–3) for the best move `bestUci` in `fen`. The normal
 * register reads the written hint; the simple one says less.
 */
export const hintLine = ({ level, hints, fen, bestUci, simple }) => {
  const hint = hints?.[level - 1];
  if (!hint) return "";
  if (!simple) {
    return `${speakableText(hint.text)}${level === 3 ? "棋盤上的黃色箭頭就是答案。" : ""}`;
  }
  let move = null;
  try {
    move = new Chess(fen).move({
      from: bestUci.slice(0, 2),
      to: bestUci.slice(2, 4),
      promotion: bestUci[4],
    });
  } catch {
    /* fall back to the written hint */
  }
  if (!move) return speakableText(hint.text);
  if (level === 1) {
    if (move.san.includes("#")) return "這裡可以直接將死對手喔！";
    if (move.captured) {
      return `最好的那步，可以吃掉對手的${PIECE_ZH[move.captured]}。`;
    }
    if (move.san.includes("+")) return "最好的那步是將軍。";
    return "最好的那步不吃子。先想想，對手想做什麼？";
  }
  if (level === 2) return `動 ${move.from} 的${PIECE_ZH[move.piece]}。`;
  return "照著棋盤上的黃色箭頭走。";
};

/** The "where do I start" board scan. */
export const scanLine = ({ lines, simple }) =>
  (simple ? lines.slice(0, 2) : lines)
    .map((line) => speakableText(line.text))
    .join(" ");
