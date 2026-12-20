import { describe, expect, it } from "vitest";

import {
  normalizeChesscomGame,
  normalizePgnGame,
  splitPgnGames,
  withBackfilledClocks,
  withBackfilledTournament,
} from "@/lib/game-sources";

const LICHESS_GAME = `[Event "Rated blitz game"]
[Site "https://lichess.org/AbCdEfGh"]
[Date "2026.09.14"]
[White "alice"]
[Black "bob"]
[Result "0-1"]
[WhiteElo "1850"]
[BlackElo "1902"]

1. e4 e5 2. Nf3 Nc6 0-1`;

const CHESSCOM_GAME = `[Event "Live Chess"]
[Site "Chess.com"]
[Date "2026.08.01"]
[White "carol"]
[Black "dan"]
[Result "1/2-1/2"]
[Link "https://www.chess.com/game/live/123456"]

1. d4 d5 1/2-1/2`;

describe("splitPgnGames", () => {
  it("splits a multi-game file and drops empty chunks", () => {
    const games = splitPgnGames(
      `${LICHESS_GAME}\r\n\r\n${CHESSCOM_GAME}\n\n\n`,
    );
    expect(games).toHaveLength(2);
    expect(games[1]).toContain('[White "carol"]');
  });

  it("returns nothing for empty input", () => {
    expect(splitPgnGames("   ")).toEqual([]);
  });
});

describe("normalizePgnGame", () => {
  it("recognizes a Lichess game URL as its source id", () => {
    expect(normalizePgnGame(LICHESS_GAME)).toMatchObject({
      source: "lichess",
      sourceId: "https://lichess.org/AbCdEfGh",
      white: "alice",
      whiteElo: 1850,
      result: "0-1",
      playedAt: new Date(2026, 8, 14).getTime(),
    });
  });

  it("uses the Chess.com Link header", () => {
    expect(normalizePgnGame(CHESSCOM_GAME)).toMatchObject({
      source: "chess.com",
      sourceId: "https://www.chess.com/game/live/123456",
      result: "1/2-1/2",
    });
  });

  it("falls back to a manual game without ids", () => {
    expect(normalizePgnGame("1. e4 e5 *")).toMatchObject({
      source: "manual",
      sourceId: null,
      white: "White",
      playedAt: null,
    });
  });
});

describe("normalizeChesscomGame", () => {
  it("maps the API shape", () => {
    expect(
      normalizeChesscomGame({
        url: "https://www.chess.com/game/live/1",
        pgn: '[Result "1-0"]\n1. e4 1-0',
        white: { username: "w", rating: 1200 },
        black: { username: "b", rating: 1100 },
        end_time: 1_700_000_000,
      }),
    ).toMatchObject({
      result: "1-0",
      whiteElo: 1200,
      playedAt: 1_700_000_000_000,
      tournament: null,
    });
  });

  it("keeps the event a tournament game was played in", () => {
    const game = normalizeChesscomGame({
      url: "https://www.chess.com/game/live/2",
      pgn: '[Tournament "https://www.chess.com/tournament/live/redirect-to/5338577"]\n[Result "1-0"]\n1. e4 1-0',
      tournament:
        "https://api.chess.com/pub/tournament/early-titled-tuesday-blitz-january-07-2025-5338577",
    });
    expect(game.tournament).toMatchObject({
      key: "chess.com:5338577",
      kind: "swiss",
    });
  });
});

describe("withBackfilledTournament", () => {
  const event = { key: "lichess:swiss:x", name: "Blitz" };

  it("adds the event to a game imported before it was kept", () => {
    expect(withBackfilledTournament({ id: "g" }, event)).toEqual({
      id: "g",
      tournament: event,
    });
  });

  it("leaves games that have one, were taken out, or have none", () => {
    expect(withBackfilledTournament({ tournament: event }, event)).toBeNull();
    expect(withBackfilledTournament({ tournament: null }, event)).toBeNull();
    expect(withBackfilledTournament({}, null)).toBeNull();
  });
});

describe("withBackfilledClocks", () => {
  const clocked = "1. e4 { [%clk 0:03:00] } *";

  it("swaps in the clocked PGN and keeps the analysis", () => {
    const record = { id: "a", pgn: "1. e4 *", analysis: { moveSummary: [] } };
    expect(withBackfilledClocks(record, clocked)).toEqual({
      ...record,
      pgn: clocked,
    });
  });

  it("leaves games alone when there is nothing to gain", () => {
    expect(withBackfilledClocks({ pgn: clocked }, clocked)).toBeNull();
    expect(withBackfilledClocks({ pgn: "1. e4 *" }, "1. e4 *")).toBeNull();
  });
});
