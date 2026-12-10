import { Chess } from "chess.js";
import { describe, expect, it, vi } from "vitest";

import {
  centipawnLoss,
  classifyPlayerMove,
  explorerQuery,
  fetchExplorer,
  pruneExplorerCache,
  formatEval,
  gameOverVerdict,
  isOutOfBook,
  MAX_TRAINING_PLY,
  moveStats,
  normalizeExplorer,
  OPPONENT_STYLES,
  pickOpponentMove,
  pickTrapMove,
  RATING_BANDS,
  resultVerdict,
  scoreToCp,
  TRAINER_PRESETS,
  trapCandidates,
  trapWarning,
} from "@/lib/opening-trainer";

// Shape of a real explorer.lichess.ovh/lichess response (trimmed).
const RAW = {
  white: 600,
  draws: 100,
  black: 300,
  moves: [
    { uci: "e7e6", san: "e6", white: 300, draws: 60, black: 140 },
    { uci: "d5c4", san: "dxc4", white: 150, draws: 20, black: 80 },
    { uci: "c7c6", san: "c6", white: 140, draws: 19, black: 71 },
    { uci: "e7e5", san: "e5", white: 10, draws: 1, black: 9 },
  ],
  opening: { eco: "D06", name: "Queen's Gambit" },
};

describe("normalizeExplorer", () => {
  it("sums games per move and keeps the opening name", () => {
    const data = normalizeExplorer(RAW);
    expect(data.total).toBe(1000);
    expect(data.moves[0]).toMatchObject({ san: "e6", games: 500 });
    expect(data.opening).toEqual({ eco: "D06", name: "Queen's Gambit" });
  });

  it("copes with an empty position", () => {
    expect(normalizeExplorer({})).toEqual({
      total: 0,
      moves: [],
      opening: null,
    });
  });
});

describe("explorerQuery", () => {
  it("joins ratings and speeds and asks for no game lists", () => {
    const query = new URLSearchParams(
      explorerQuery("fen here", { ratings: [1600, 1800], speeds: ["rapid"] }),
    );
    expect(query.get("ratings")).toBe("1600,1800");
    expect(query.get("speeds")).toBe("rapid");
    expect(query.get("topGames")).toBe("0");
  });
});

describe("pickOpponentMove", () => {
  const explorer = normalizeExplorer(RAW);

  it("follows real frequencies in mainline style", () => {
    // 500 / 1000 games are e6: a roll in the first half lands on it.
    expect(
      pickOpponentMove(explorer, OPPONENT_STYLES.mainline, () => 0.49).san,
    ).toBe("e6");
    expect(
      pickOpponentMove(explorer, OPPONENT_STYLES.mainline, () => 0.999).san,
    ).toBe("e5");
  });

  it("drops moves below the minimum share", () => {
    const style = { exponent: 1, minShare: 0.05 };
    const seen = new Set(
      [0, 0.3, 0.6, 0.9, 0.9999].map(
        (roll) => pickOpponentMove(explorer, style, () => roll).san,
      ),
    );
    expect(seen.has("e5")).toBe(false);
  });

  it("makes sidelines likelier in explore style", () => {
    const share = (style) => {
      const weights = explorer.moves.map((m) => m.games ** style.exponent);
      return weights[3] / weights.reduce((a, b) => a + b, 0);
    };
    expect(share(OPPONENT_STYLES.explore)).toBeGreaterThan(
      share(OPPONENT_STYLES.mainline) * 3,
    );
  });

  it("returns null without games", () => {
    expect(
      pickOpponentMove({ total: 0, moves: [] }, OPPONENT_STYLES.mainline),
    ).toBeNull();
  });
});

describe("isOutOfBook", () => {
  it("stops on thin data, missing data or the ply limit", () => {
    expect(isOutOfBook({ total: 10 }, 6)).toBe(true);
    expect(isOutOfBook(null, 6)).toBe(true);
    expect(isOutOfBook({ total: 5000 }, MAX_TRAINING_PLY)).toBe(true);
    expect(isOutOfBook({ total: 5000 }, 6)).toBe(false);
  });
});

describe("scoring", () => {
  it("maps mates beyond material", () => {
    expect(scoreToCp({ isMate: true, mateIn: 3, scoreCp: null })).toBe(9997);
    expect(scoreToCp({ isMate: true, mateIn: -2, scoreCp: null })).toBe(-9998);
    expect(scoreToCp({ isMate: false, mateIn: null, scoreCp: 42 })).toBe(42);
  });

  it("measures loss against the best move", () => {
    // Best keeps +0.30; after the move the opponent is +0.50 → mover -0.50.
    expect(centipawnLoss(30, 50)).toBe(80);
    // Finding something better than the engine's pick never goes negative.
    expect(centipawnLoss(30, -60)).toBe(0);
  });

  it("classifies moves by loss", () => {
    expect(classifyPlayerMove(20)).toBe("good");
    expect(classifyPlayerMove(60)).toBe("inaccuracy");
    expect(classifyPlayerMove(200)).toBe("mistake");
  });

  it("grades the final position", () => {
    expect(resultVerdict(100)).toMatchObject({
      level: "advantage",
      passed: true,
    });
    expect(resultVerdict(-10)).toMatchObject({ level: "solid", passed: true });
    expect(resultVerdict(-80)).toMatchObject({ level: "worse", passed: false });
    expect(resultVerdict(-300)).toMatchObject({ level: "lost", passed: false });
  });

  it("formats evals from the player's side", () => {
    expect(formatEval(35)).toBe("+0.35");
    expect(formatEval(-120)).toBe("-1.20");
    expect(formatEval(9997)).toBe("#3");
  });
});

describe("moveStats", () => {
  it("matches by SAN and scores from the mover's side", () => {
    const stats = moveStats(normalizeExplorer(RAW), "dxc4", "black");
    expect(stats.games).toBe(250);
    expect(stats.share).toBeCloseTo(0.25);
    expect(stats.score).toBeCloseTo((80 + 10) / 250);
  });

  it("matches castling despite the explorer's king-takes-rook UCI", () => {
    const explorer = normalizeExplorer({
      white: 1,
      draws: 0,
      black: 0,
      moves: [{ uci: "e1h1", san: "O-O", white: 1, draws: 0, black: 0 }],
    });
    expect(moveStats(explorer, "O-O+", "white")?.games).toBe(1);
  });

  it("is null for a move nobody played", () => {
    expect(moveStats(normalizeExplorer(RAW), "h6", "black")).toBeNull();
  });
});

describe("fetchExplorer", () => {
  it("sends the token and caches by position", async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => RAW,
    }));
    const options = {
      ratings: [1600],
      speeds: ["rapid"],
      token: " abc ",
      fetchImpl,
    };
    const fen = "rnbqkbnr/ppp1pppp/8/3p4/2PP4/8/PP2PPPP/RNBQKBNR b KQkq - 0 2";
    const first = await fetchExplorer(fen, options);
    // Same position, different move counters → cache hit.
    await fetchExplorer(fen.replace("0 2", "0 9"), options);
    expect(first.total).toBe(1000);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls[0][1].headers.Authorization).toBe("Bearer abc");
  });

  it("explains a missing token", async () => {
    const fetchImpl = async () => ({ ok: false, status: 401 });
    await expect(
      fetchExplorer("8/8/8/8/8/8/8/K6k w - - 0 1", {
        ratings: [1600],
        speeds: ["rapid"],
        token: "",
        fetchImpl,
      }),
    ).rejects.toThrow("token");
  });
});

describe("TRAINER_PRESETS", () => {
  it("are legal lines", () => {
    for (const preset of TRAINER_PRESETS) {
      const chess = new Chess();
      for (const san of preset.moves) expect(chess.move(san)).toBeTruthy();
    }
  });
});

describe("trap mode", () => {
  const explorer = normalizeExplorer(RAW);

  it("checks the most played moves above the share floor", () => {
    expect(trapCandidates(explorer, 0.05).map((m) => m.san)).toEqual([
      "e6",
      "dxc4",
      "c6",
    ]);
    expect(trapCandidates({ total: 0, moves: [] })).toEqual([]);
  });

  it("only picks dubious moves, weighted by games", () => {
    const [e6, dxc4, c6] = explorer.moves;
    const evaluated = [
      { move: e6, loss: 5 },
      { move: dxc4, loss: 80 },
      { move: c6, loss: 150 },
    ];
    // dxc4 250 games, c6 230 games → first half of the roll is dxc4.
    expect(pickTrapMove(evaluated, () => 0.1).move.san).toBe("dxc4");
    expect(pickTrapMove(evaluated, () => 0.99).move.san).toBe("c6");
    expect(pickTrapMove([{ move: e6, loss: 10 }])).toBeNull();
  });

  it("warns when a popular move loses a lot", () => {
    const [e6, dxc4, , e5] = explorer.moves;
    expect(
      trapWarning(
        [
          { move: e6, loss: 0 },
          { move: dxc4, loss: 200 },
          { move: e5, loss: 300 },
        ],
        explorer.total,
      ),
    ).toEqual({ share: 0.25, count: 1 });
    expect(trapWarning([{ move: e6, loss: 0 }], explorer.total)).toBeNull();
  });

  it("gives every rating band an engine strength", () => {
    for (const band of RATING_BANDS) expect(band.engineElo).toBeGreaterThan(0);
  });
});

const fakeStorage = (entries) => {
  const map = new Map(Object.entries(entries));
  return {
    get length() {
      return map.size;
    },
    key: (index) => [...map.keys()][index] ?? null,
    getItem: (key) => map.get(key) ?? null,
    removeItem: (key) => map.delete(key),
    keys: () => [...map.keys()].toSorted(),
  };
};

describe("pruneExplorerCache", () => {
  it("drops expired entries and the oldest beyond the limit, nothing else", () => {
    const day = 24 * 60 * 60 * 1000;
    const now = 100 * day;
    const entry = (age) => JSON.stringify({ at: now - age * day, data: {} });
    const storage = fakeStorage({
      "opening-explorer:a": entry(1),
      "opening-explorer:b": entry(2),
      "opening-explorer:c": entry(3),
      "opening-explorer:old": entry(40),
      "opening-explorer:broken": "{",
      "other-setting": "keep me",
    });
    pruneExplorerCache(storage, 2, now);
    expect(storage.keys()).toEqual([
      "opening-explorer:a",
      "opening-explorer:b",
      "other-setting",
    ]);
  });
});

describe("centipawnLoss with mate scores", () => {
  it("doesn't call a still-winning move a 90-pawn loss", () => {
    // Before: mate in 6 for the mover. After: opponent at -7.00.
    expect(centipawnLoss(9994, -700)).toBe(0);
  });
  it("caps a lost mate at 10 pawns", () => {
    // Before: +1.00. After: the opponent mates in 2.
    expect(centipawnLoss(100, 9998)).toBe(1100);
  });
  it("still sees a drop from winning to equal", () => {
    expect(centipawnLoss(9994, 0)).toBe(1000);
  });
});

describe("gameOverVerdict", () => {
  it("reads mates and draws from the player's side", () => {
    const mated = new Chess();
    for (const san of ["f3", "e5", "g4", "Qh4#"]) mated.move(san);
    expect(gameOverVerdict(mated, "white")).toMatchObject({
      level: "lost",
      passed: false,
    });
    expect(gameOverVerdict(mated, "black")).toMatchObject({
      level: "advantage",
      passed: true,
    });
    const stalemate = new Chess("7k/5Q2/6K1/8/8/8/8/8 b - - 0 1");
    expect(gameOverVerdict(stalemate, "white").label).toContain("逼和");
  });
});
