import { Chess } from "chess.js";
import { describe, expect, it } from "vitest";

import {
  archiveKeyOf,
  archivePgnFor,
  buildAnnotatedPgn,
  buildCoachedRecord,
  gameResult,
  gameUpToFen,
  isArchiveStale,
  isNotable,
  momentComment,
  shouldAutoArchive,
  summarizeLog,
} from "@/lib/coached-game";

const START = new Chess().fen();

// 1. e4 e5 2. Nf3 — White coached; 2. Qh5 was tried first and taken back.
const playGame = () => {
  const g = new Chess();
  g.move("e4");
  g.move("e5");
  g.move("Nf3");
  return g;
};
const fenBefore = (g, ply) => g.history({ verbose: true })[ply].before;

const makeLog = (g) => [
  {
    fen: START,
    moveNumber: 1,
    side: "w",
    san: "e4",
    uci: "e2e4",
    verdict: "best",
    winBefore: 52,
    winAfter: 52,
    critical: null,
    bestSan: "e4",
    bestLineSan: ["e4"],
    hintsUsed: 0,
    scanUsed: false,
    thoughts: "",
  },
  {
    fen: fenBefore(g, 2),
    moveNumber: 2,
    side: "w",
    san: "Qh5",
    uci: "d1h5",
    verdict: "mistake",
    winBefore: 55,
    winAfter: 40,
    critical: "clear-best",
    bestSan: "Nf3",
    bestLineSan: ["Nf3", "Nc6", "Bb5"],
    hintsUsed: 1,
    scanUsed: false,
    thoughts: "想快點攻 f7 {急}",
    retried: true,
  },
  {
    fen: fenBefore(g, 2),
    moveNumber: 2,
    side: "w",
    san: "Nf3",
    uci: "g1f3",
    verdict: "best",
    winBefore: 55,
    winAfter: 55,
    critical: "clear-best",
    bestSan: "Nf3",
    bestLineSan: ["Nf3", "Nc6"],
    hintsUsed: 0,
    scanUsed: true,
    thoughts: "",
  },
];

describe("summarizeLog", () => {
  it("counts critical moments, mistakes, take-backs and hints", () => {
    const g = playGame();
    expect(summarizeLog(makeLog(g))).toEqual({
      coachedMoves: 3,
      critical: 2,
      solvedFirstTry: 1,
      inaccuracies: 0,
      mistakes: 1,
      blunders: 0,
      takebacks: 1,
      hintsUsed: 1,
      answersRevealed: 0,
    });
  });

  it("flags notable moments", () => {
    const [plain, mistake, critical] = makeLog(playGame());
    expect(isNotable(plain)).toBe(false);
    expect(isNotable(mistake)).toBe(true);
    expect(isNotable(critical)).toBe(true);
  });
});

describe("gameResult", () => {
  it("reports checkmate, and * for unfinished games", () => {
    const mate = new Chess();
    for (const san of ["f3", "e5", "g4", "Qh4#"]) mate.move(san);
    expect(gameResult(mate)).toBe("0-1");
    expect(gameResult(playGame())).toBe("*");
  });
});

describe("momentComment", () => {
  it("keeps PGN comments well-formed", () => {
    const comment = momentComment(makeLog(playGame())[1]);
    expect(comment).toContain("失誤");
    expect(comment).toContain("最佳 Nf3 Nc6 Bb5");
    expect(comment).toContain("悔棋重下");
    expect(comment).toContain("用了 1 個提示");
    expect(comment).not.toContain("}");
  });
});

describe("buildAnnotatedPgn", () => {
  it("keeps taken-back moves as variations and still parses", () => {
    const g = playGame();
    const pgn = buildAnnotatedPgn({
      game: g,
      log: makeLog(g),
      white: "Ethan",
      black: "Stockfish",
      date: new Date(2026, 11, 7).getTime(),
    });
    expect(pgn).toContain('[White "Ethan"]');
    expect(pgn).toContain('[Date "2026.12.07"]');
    expect(pgn).toMatch(/2\. Nf3 \{[^}]*最佳著[^}]*\} \(2\. Qh5\? \{[^}]*\}\)/);

    const reloaded = new Chess();
    reloaded.loadPgn(pgn);
    expect(reloaded.history()).toEqual(["e4", "e5", "Nf3"]);
  });

  it("numbers a black move that follows a comment", () => {
    const g = playGame();
    const pgn = buildAnnotatedPgn({ game: g, log: makeLog(g).slice(0, 1) });
    expect(pgn).toContain("1... e5");
  });

  it("records a custom start position", () => {
    const fen = "4k3/8/8/8/8/8/4P3/4K3 w - - 0 1";
    const g = new Chess(fen);
    g.move("e4");
    const pgn = buildAnnotatedPgn({ game: g, log: [] });
    expect(pgn).toContain(`[FEN "${fen}"]`);
    const reloaded = new Chess();
    reloaded.loadPgn(pgn);
    expect(reloaded.history()).toEqual(["e4"]);
  });
});

describe("buildAnnotatedPgn after undoing several moves", () => {
  // Played 2. Bc4 Nf6 3. d3 (inaccuracy), then undid back to before 2. Bc4
  // and played 2. Nf3 instead.
  const game = new Chess();
  for (const san of ["e4", "e5", "Nf3", "Nc6"]) game.move(san);
  const abandoned = new Chess();
  for (const san of ["e4", "e5", "Bc4", "Nf6"]) abandoned.move(san);
  const moment = (line, san, uci, verdict) => {
    const board = new Chess();
    for (const m of line) board.move(m);
    return {
      fen: board.fen(),
      moveNumber: Number(board.fen().split(" ")[5]),
      side: board.turn(),
      san,
      uci,
      line,
      verdict,
      winBefore: 50,
      winAfter: 45,
      critical: null,
      bestSan: null,
      bestLineSan: [],
      hintsUsed: 0,
    };
  };
  const log = [
    moment(["e4", "e5"], "Bc4", "f1c4", "good"),
    moment(["e4", "e5", "Bc4", "Nf6"], "d3", "d2d3", "inaccuracy"),
    moment(["e4", "e5"], "Nf3", "g1f3", "best"),
  ];

  it("keeps the abandoned line as a variation where it branched off", () => {
    const pgn = buildAnnotatedPgn({ game, log });
    expect(pgn).toMatch(
      /2\. Nf3 \{[^}]*\} \(2\. Bc4 \{[^}]*\} 2\.\.\. Nf6 3\. d3\?! \{[^}]*\}\) 2\.\.\. Nc6/,
    );
    const reloaded = new Chess();
    reloaded.loadPgn(pgn);
    expect(reloaded.history()).toEqual(["e4", "e5", "Nf3", "Nc6"]);
  });

  it("skips logged moves whose line no longer replays", () => {
    const broken = { ...log[1], line: ["e4", "Qh5"] };
    const pgn = buildAnnotatedPgn({ game, log: [broken] });
    expect(pgn).not.toContain("d3");
  });
});

describe("archivePgnFor", () => {
  it("names the coached side after the student and drops variations", () => {
    const g = playGame();
    const record = buildCoachedRecord({
      id: "coached-1",
      startedAt: new Date(2026, 11, 7).getTime(),
      game: g,
      moveHistory: [],
      log: makeLog(g),
      opponentMode: "self",
      opponentLabel: "我自己下",
      playerColor: "white",
      white: "Ethan",
      black: "黑方",
    });
    const pgn = archivePgnFor(record, "ethan_chess");
    expect(pgn).toContain('[White "ethan_chess"]');
    expect(pgn).toContain('[Black "對手（自己下）"]');
    expect(pgn).toContain('[Date "2026.12.07"]');
    expect(pgn).not.toContain("Qh5");
    const reloaded = new Chess();
    reloaded.loadPgn(pgn);
    expect(reloaded.history()).toEqual(["e4", "e5", "Nf3"]);
  });
});

describe("buildCoachedRecord", () => {
  it("stores the log, its summary and both PGNs", () => {
    const g = playGame();
    const record = buildCoachedRecord({
      id: "coached-1",
      startedAt: 1,
      game: g,
      moveHistory: g.history().map((san) => ({ san })),
      log: makeLog(g),
      opponentMode: "self",
      opponentLabel: "我自己下",
      playerColor: "white",
      difficulty: "elo-1800",
      boardOrientation: "white",
      white: "Ethan",
      black: "黑方",
    });
    expect(record.kind).toBe("coached");
    expect(record.opponent).toBe("manual");
    expect(record.name).toBe("陪練 · vs 我自己下 · 3 步");
    expect(record.coached.summary.takebacks).toBe(1);
    expect(record.coached.log).toHaveLength(3);
    expect(record.annotatedPgn).toContain("Qh5?");
  });
});

describe("gameUpToFen", () => {
  it("replays the game up to the position", () => {
    const g = playGame();
    const upTo = gameUpToFen(g.pgn(), fenBefore(g, 2));
    expect(upTo.history()).toEqual(["e4", "e5"]);
  });

  it("falls back to the bare position when it's off the main line", () => {
    const fen = "4k3/8/8/8/8/8/4P3/4K3 w - - 0 1";
    const upTo = gameUpToFen(playGame().pgn(), fen);
    expect(upTo.fen()).toBe(fen);
    expect(upTo.history()).toEqual([]);
  });
});

describe("shouldAutoArchive / isArchiveStale / archiveKeyOf", () => {
  const record = (plies, log = []) => ({
    moveHistory: Array.from({ length: plies }, () => ({})),
    coached: { log },
  });

  it("archives long games, and short ones only when something went wrong", () => {
    expect(shouldAutoArchive(record(12))).toBe(true);
    expect(shouldAutoArchive(record(4))).toBe(false);
    expect(shouldAutoArchive(record(4, [{ verdict: "inaccuracy" }]))).toBe(
      true,
    );
    expect(
      shouldAutoArchive(record(4, [{ verdict: "good", hintsUsed: 3 }])),
    ).toBe(true);
    expect(shouldAutoArchive(record(1, [{ verdict: "blunder" }]))).toBe(false);
  });

  it("is stale when the game went on or a move was retried", () => {
    const r = record(6, [{}, {}]);
    expect(isArchiveStale(r, undefined)).toBe(false);
    expect(
      isArchiveStale(r, { moveHistory: r.moveHistory, coachedLogLength: 2 }),
    ).toBe(false);
    expect(
      isArchiveStale(r, { moveHistory: r.moveHistory, coachedLogLength: 1 }),
    ).toBe(true);
    expect(isArchiveStale(r, { moveHistory: [{}], coachedLogLength: 2 })).toBe(
      true,
    );
    expect(archiveKeyOf(r)).toBe("6:2");
  });
});
