/**
 * After a coached-play mistake: where the student's thinking went wrong,
 * without naming the better move. Built from engine facts already on the
 * moment (best move, the opponent's punishing reply) but phrased as
 * directions — what the reply exploits, what *kind* of move was better —
 * so the student can go back and find it. The answer itself stays behind a
 * button. Pure chess.js, no engine.
 */

import { Chess } from "chess.js";

import { scanPosition } from "./board-scan";
import { PIECE_ZH } from "./critical-moment";

const isGood = (verdict) => verdict === "best" || verdict === "good";

const tryMove = (fen, san) => {
  if (!fen || !san) return null;
  try {
    const chess = new Chess(fen);
    const move = chess.move(san);
    return { move, after: chess.fen() };
  } catch {
    return null;
  }
};

/**
 * @param {{ fen: string, san: string, bestSan: string|null, refutationSan: string[], verdict: string }} moment
 * @returns {{ tone: 'danger'|'chance'|'tip', text: string }[]}
 */
export const mistakeDirection = (moment) => {
  if (!moment || isGood(moment.verdict)) return [];
  const played = tryMove(moment.fen, moment.san);
  if (!played) return [];
  const best =
    moment.bestSan && moment.bestSan !== moment.san
      ? tryMove(moment.fen, moment.bestSan)?.move
      : null;
  const reply = tryMove(played.after, moment.refutationSan?.[0])?.move;
  const lines = [];

  // 1. What the opponent can do now — the hole in the student's move.
  if (reply) {
    if (reply.san.includes("#")) {
      lines.push({
        tone: "danger",
        text: "你這步之後，對手有將死的機會。走之前，先把對手所有的將軍都看一遍。",
      });
    } else if (reply.captured) {
      lines.push({
        tone: "danger",
        text: `你這步之後，對手可以吃掉你在 ${reply.to} 的${PIECE_ZH[reply.captured]}。走之前問自己：這步之後，哪顆子會沒人保護？`,
      });
    } else if (reply.san.includes("+")) {
      lines.push({
        tone: "danger",
        text: "你這步之後，對手可以將軍，打亂你的計畫。走之前檢查：對手有沒有將軍？",
      });
    } else {
      lines.push({
        tone: "danger",
        text: "你這步之後，對手有一步很好的回應。想想對手下一步最想走什麼，你的走法有沒有阻止它？",
      });
    }
  }

  // 2. Which way the better move points — the kind of move, never the move.
  if (best) {
    const threatened = scanPosition(moment.fen).threatened;
    const rescues = threatened.some((t) => t.square === best.from);
    if (best.san.includes("#")) {
      lines.push({
        tone: "chance",
        text: "原本的局面有將死的機會！遇到這種局面，先檢查所有將軍。",
      });
    } else if (rescues) {
      lines.push({
        tone: "danger",
        text: "下這步之前，你有一顆子正被威脅。先照顧被攻擊的子，再想別的計畫。",
      });
    } else if (best.captured) {
      lines.push({
        tone: "chance",
        text: "原本的局面有值得吃的子。看看對手哪顆子沒人保護，或能不能用便宜的子換貴的子。",
      });
    } else if (best.san.includes("+")) {
      lines.push({
        tone: "chance",
        text: "原本的局面要考慮強制著：先看看有哪些將軍，算一下對手怎麼回。",
      });
    } else if (played.move.captured || played.move.san.includes("+")) {
      lines.push({
        tone: "tip",
        text: "這裡不急著吃子或將軍。更好的是一步安靜的棋：改善子的位置，或先預防對手的計畫。",
      });
    } else {
      lines.push({
        tone: "tip",
        text: "更好的是一步安靜的棋（不吃子、不將軍）。想想哪顆子還沒發揮作用，或對手接下來想做什麼。",
      });
    }
    if (best.from === played.move.from && best.to !== played.move.to) {
      lines.push({
        tone: "tip",
        text: `你動的那顆${PIECE_ZH[best.piece]}是對的，但格子不對。想想它還能走到哪裡。`,
      });
    }
  }

  return lines;
};
