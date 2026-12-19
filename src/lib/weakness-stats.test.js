import { describe, expect, it } from "vitest";

import { THEME_LABELS } from "@/lib/middlegame-diagnosis";
import {
  aggregateMistakeCategories,
  buildDailyFocus,
  buildParentWeeklySummary,
  gameDate,
  gamesInTimeClass,
  isCoachedGame,
  lichessTrainingUrl,
  mySideForGame,
  recentGamesForPlayer,
  resolveTrackedUsername,
  studentSummary,
  timeClassBreakdown,
  weeklyTrend,
  withCoachedGames,
} from "@/lib/weakness-stats";

const daysAgo = (n) => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, "0")}.${String(d.getDate()).padStart(2, "0")}`;
};

const makeGame = ({
  white = "Kiddo",
  black = "Opponent",
  date,
  moveSummary = [],
  accuracy = { white: 80, black: 75 },
}) => ({
  id: `${white}-${black}-${date}-${Math.random()}`,
  createdAt: Date.now(),
  headers: { White: white, Black: black, Date: date },
  analysis: {
    moveSummary,
    white: { accuracy: accuracy.white },
    black: { accuracy: accuracy.black },
  },
});

const errorMove = (side, categories) => ({
  side,
  isError: true,
  categories,
});

describe("resolveTrackedUsername", () => {
  it("picks the most frequent username across White/Black headers", () => {
    const games = [
      makeGame({ white: "Kiddo", black: "A", date: daysAgo(1) }),
      makeGame({ white: "B", black: "Kiddo", date: daysAgo(2) }),
      makeGame({ white: "Kiddo", black: "C", date: daysAgo(3) }),
      makeGame({ white: "D", black: "E", date: daysAgo(4) }),
    ];
    expect(resolveTrackedUsername(games)).toBe("Kiddo");
  });

  it("returns null for an empty archive", () => {
    expect(resolveTrackedUsername([])).toBeNull();
  });
});

describe("mySideForGame", () => {
  it("matches White, Black, or neither (case-insensitive)", () => {
    const game = makeGame({
      white: "Kiddo",
      black: "Opponent",
      date: daysAgo(1),
    });
    expect(mySideForGame(game, "kiddo")).toBe("w");
    expect(mySideForGame(game, "OPPONENT")).toBe("b");
    expect(mySideForGame(game, "SomeoneElse")).toBeNull();
  });
});

describe("gameDate", () => {
  it("parses a valid chess.com Date header", () => {
    const game = makeGame({ date: "2024.01.15" });
    const d = gameDate(game);
    expect(d.getFullYear()).toBe(2024);
    expect(d.getMonth()).toBe(0);
    expect(d.getDate()).toBe(15);
  });

  it("falls back to createdAt when the header is unknown", () => {
    const game = makeGame({ date: "????.??.??" });
    expect(gameDate(game).getTime()).toBe(game.createdAt);
  });
});

describe("aggregateMistakeCategories", () => {
  it("tallies categories only for the tracked player's own moves", () => {
    const games = [
      makeGame({
        white: "Kiddo",
        black: "Opponent",
        date: daysAgo(1),
        moveSummary: [
          errorMove("w", [
            { id: "hanging-piece", label: "Left a piece hanging" },
          ]),
          errorMove("b", [{ id: "missed-fork", label: "Missed a fork" }]), // opponent's mistake, ignored
        ],
      }),
      makeGame({
        white: "Opponent",
        black: "Kiddo",
        date: daysAgo(2),
        moveSummary: [
          errorMove("b", [
            { id: "hanging-piece", label: "Left a piece hanging" },
            { id: "walked-into-fork", label: "Walked into a fork" },
          ]),
        ],
      }),
    ];

    const result = aggregateMistakeCategories(games, "Kiddo");
    expect(result[0]).toMatchObject({ id: "hanging-piece", count: 2 });
    expect(result.find((c) => c.id === "walked-into-fork")).toMatchObject({
      count: 1,
    });
    expect(result.find((c) => c.id === "missed-fork")).toBeUndefined();
  });

  it("respects the sinceDays window", () => {
    const games = [
      makeGame({
        white: "Kiddo",
        date: daysAgo(1),
        moveSummary: [errorMove("w", [{ id: "hanging-piece", label: "x" }])],
      }),
      makeGame({
        white: "Kiddo",
        date: daysAgo(40),
        moveSummary: [errorMove("w", [{ id: "hanging-piece", label: "x" }])],
      }),
    ];
    expect(
      aggregateMistakeCategories(games, "Kiddo", { sinceDays: 7 })[0].count,
    ).toBe(1);
    expect(aggregateMistakeCategories(games, "Kiddo")[0].count).toBe(2);
  });
});

describe("buildDailyFocus", () => {
  it("maps a tactical category to its puzzle theme", () => {
    const focus = buildDailyFocus([
      { id: "walked-into-fork", label: "Walked into a fork", count: 5 },
    ]);
    expect(focus).toMatchObject({
      categoryId: "walked-into-fork",
      puzzleTheme: "fork",
    });
  });

  it("returns a null puzzleTheme for categories with no clean mapping", () => {
    const focus = buildDailyFocus([
      {
        id: "unclassified",
        label: "Mistake — no clear tactic detected",
        count: 3,
      },
    ]);
    expect(focus.puzzleTheme).toBeNull();
  });

  it("returns null when there are no categories", () => {
    expect(buildDailyFocus([])).toBeNull();
  });
});

describe("recentGamesForPlayer", () => {
  it("sorts newest first and respects the limit", () => {
    const games = [
      makeGame({ white: "Kiddo", date: daysAgo(5) }),
      makeGame({ white: "Kiddo", date: daysAgo(1) }),
      makeGame({ white: "Kiddo", date: daysAgo(3) }),
    ];
    const rows = recentGamesForPlayer(games, "Kiddo", 2);
    expect(rows).toHaveLength(2);
    expect(rows[0].date.getTime()).toBeGreaterThan(rows[1].date.getTime());
  });
});

describe("buildParentWeeklySummary", () => {
  it("produces plain-language bullets mentioning this week's game count", () => {
    const games = [
      makeGame({
        white: "Kiddo",
        date: daysAgo(1),
        moveSummary: [
          errorMove("w", [
            { id: "walked-into-fork", label: "Walked into a fork" },
          ]),
        ],
      }),
    ];
    const bullets = buildParentWeeklySummary(games, "Kiddo");
    expect(bullets.some((b) => b.includes("1 局"))).toBe(true);
  });

  it("handles an archive with no games this week", () => {
    const bullets = buildParentWeeklySummary([], "Kiddo");
    expect(bullets[0]).toContain("還沒有下棋紀錄");
  });
});

describe("mySideForGame — several accounts", () => {
  const game = { headers: { White: "Kid_Alt", Black: "someone" } };

  it("matches any of the player's accounts, case-insensitively", () => {
    expect(mySideForGame(game, ["kid123", "kid_alt"])).toBe("w");
    expect(mySideForGame(game, "KID_ALT")).toBe("w");
    expect(mySideForGame(game, ["nobody"])).toBeNull();
    expect(mySideForGame(game, [])).toBeNull();
  });
});

describe("weeklyTrend / studentSummary", () => {
  const DAY = 24 * 60 * 60 * 1000;
  const pgnDate = (daysAgo) => {
    const d = new Date(Date.now() - daysAgo * DAY);
    return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, "0")}.${String(d.getDate()).padStart(2, "0")}`;
  };
  const game = (daysAgo, accuracy, errors, white = "kid") => ({
    headers: { White: white, Black: "opp", Date: pgnDate(daysAgo) },
    analysis: {
      white: { accuracy },
      black: { accuracy: 50 },
      moveSummary: [
        ...Array.from({ length: errors }, () => ({
          side: "w",
          isError: true,
          categories: [{ id: "hanging-piece", label: "hung a piece" }],
        })),
        { side: "b", isError: true, categories: [] }, // opponent's — ignored
      ],
    },
  });
  const games = [
    game(1, 80, 1),
    game(2, 70, 3),
    game(9, 60, 4),
    game(30, 99, 0, "someone-else"), // not the player
  ];

  it("buckets the player's games into weeks, oldest first", () => {
    const trend = weeklyTrend(games, ["kid"], { weeks: 3 });
    expect(trend).toHaveLength(3);
    expect(trend.map((w) => w.games)).toEqual([0, 1, 2]);
    expect(trend[2]).toMatchObject({ accuracy: 75, errorsPerGame: 2 });
    expect(trend[1]).toMatchObject({ accuracy: 60, errorsPerGame: 4 });
    expect(trend[0]).toMatchObject({ accuracy: null, errorsPerGame: null });
  });

  it("summarizes a student's week for the coach overview", () => {
    expect(studentSummary(games, ["kid"])).toMatchObject({
      gamesThisWeek: 2,
      accuracyThisWeek: 75,
      accuracyLastWeek: 60,
      errorsPerGame: 2,
      topCategory: { id: "hanging-piece", count: 8 },
    });
  });

  it("handles a student with no games", () => {
    expect(studentSummary([], ["kid"])).toMatchObject({
      gamesThisWeek: 0,
      accuracyThisWeek: null,
      topCategory: null,
      lastPlayed: null,
    });
  });
});

describe("lichessTrainingUrl", () => {
  it("maps mistake categories to Lichess theme training", () => {
    expect(lichessTrainingUrl("walked-into-fork")).toBe(
      "https://lichess.org/training/fork",
    );
    expect(lichessTrainingUrl("hanging-piece")).toBe(
      "https://lichess.org/training/hangingPiece",
    );
    expect(lichessTrainingUrl("missed-mate")).toBe(
      "https://lichess.org/training/mate",
    );
    expect(lichessTrainingUrl("missed-material")).toBe(
      "https://lichess.org/training/hangingPiece",
    );
    expect(lichessTrainingUrl("unclassified")).toBeNull();
  });

  it("links every tactical theme the middlegame diagnosis can show", () => {
    for (const id of Object.keys(THEME_LABELS)) {
      expect(lichessTrainingUrl(id), id).not.toBeNull();
    }
  });
});

describe("time-control split", () => {
  const timed = (timeControl, overrides = {}) => ({
    ...makeGame({ date: daysAgo(1), ...overrides }),
    headers: {
      White: "Kiddo",
      Black: "Opponent",
      Date: daysAgo(1),
      TimeControl: timeControl,
    },
  });

  it("gamesInTimeClass keeps one time class, or everything for 'all'", () => {
    const games = [timed("180+2"), timed("900+10"), timed(undefined)];
    expect(gamesInTimeClass(games, "blitz")).toEqual([games[0]]);
    expect(gamesInTimeClass(games, "rapid")).toEqual([games[1]]);
    expect(gamesInTimeClass(games, "other")).toEqual([games[2]]);
    expect(gamesInTimeClass(games, "all")).toBe(games);
  });

  it("timeClassBreakdown compares accuracy, errors and time trouble", () => {
    const blitz = {
      ...timed("180+2", {
        moveSummary: [errorMove("w", []), {}, errorMove("w", []), {}],
        accuracy: { white: 60, black: 70 },
      }),
      // White's second error (ply 2) starts with 20 s left → time trouble.
      pgn: "1. e4 {[%clk 0:00:20]} e5 {[%clk 0:02:00]} 2. Nf3 {[%clk 0:00:10]} Nc6 {[%clk 0:02:00]}",
    };
    const rapid = timed("900+10", {
      moveSummary: [errorMove("w", [])],
      accuracy: { white: 85, black: 70 },
    });

    const rows = timeClassBreakdown([rapid, blitz], "Kiddo");
    expect(rows.map((r) => r.timeClass)).toEqual(["blitz", "rapid"]);
    expect(rows[0]).toMatchObject({
      games: 1,
      accuracy: 60,
      errorsPerGame: 2,
      timePressureErrors: 1,
      clockedErrors: 2,
    });
    // No clock comments → unknown, not zero.
    expect(rows[1]).toMatchObject({
      accuracy: 85,
      errorsPerGame: 1,
      timePressureErrors: null,
    });
  });
});

describe("coached-play games", () => {
  const coachedGame = () => ({
    ...makeGame({ date: daysAgo(1) }),
    source: "coached",
    coachedMistakes: [
      {
        side: "w",
        isError: true,
        categories: [{ id: "missed-fork", label: "fork" }],
      },
      {
        side: "w",
        isError: false,
        categories: [{ id: "needed-answer", label: "answer" }],
      },
      {
        side: "b",
        isError: true,
        categories: [{ id: "missed-pin", label: "pin" }],
      },
    ],
  });

  it("counts the player's taken-back mistakes, not revealed answers", () => {
    const counts = aggregateMistakeCategories([coachedGame()], "Kiddo");
    expect(counts).toEqual([{ id: "missed-fork", label: "fork", count: 1 }]);
  });

  it("drops coached games when they're not wanted", () => {
    const real = makeGame({ date: daysAgo(1) });
    const games = [real, coachedGame()];
    expect(withCoachedGames(games, true)).toHaveLength(2);
    expect(withCoachedGames(games, false)).toEqual([real]);
    expect(games.filter(isCoachedGame)).toHaveLength(1);
  });
});
