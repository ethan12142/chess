import { afterEach, describe, expect, it, vi } from "vitest";

import {
  fetchLichessMonthGames,
  monthsSince,
  normalizeLichessGame,
} from "@/lib/lichess-api";

afterEach(() => vi.unstubAllGlobals());

describe("monthsSince", () => {
  it("lists months newest first back to account creation", () => {
    const months = monthsSince(new Date(2025, 10, 15).getTime(), {
      now: new Date(2026, 1, 3),
    });
    expect(months.map((m) => m.key)).toEqual([
      "2026-2",
      "2026-1",
      "2025-12",
      "2025-11",
    ]);
  });

  it("caps very old accounts", () => {
    expect(monthsSince(0, { now: new Date(2026, 0, 1), cap: 12 })).toHaveLength(
      12,
    );
  });
});

describe("normalizeLichessGame", () => {
  it("maps players, ratings and result", () => {
    expect(
      normalizeLichessGame({
        id: "AbCdEfGh",
        winner: "black",
        status: "mate",
        createdAt: 1,
        speed: "blitz",
        players: {
          white: { user: { name: "alice" }, rating: 1800 },
          black: { aiLevel: 3 },
        },
        pgn: "1. e4 *",
      }),
    ).toMatchObject({
      sourceId: "https://lichess.org/AbCdEfGh",
      white: "alice",
      black: "Stockfish level 3",
      whiteElo: 1800,
      result: "0-1",
    });
  });

  it("treats a finished game without a winner as a draw", () => {
    expect(
      normalizeLichessGame({ id: "x", status: "draw", players: {} }).result,
    ).toBe("1/2-1/2");
  });
});

describe("fetchLichessMonthGames", () => {
  it("parses ndjson, keeps standard games and sends the token", async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      text: async () =>
        [
          JSON.stringify({
            id: "a",
            variant: "standard",
            winner: "white",
            players: {},
            pgn: "1. e4 1-0",
          }),
          JSON.stringify({
            id: "b",
            variant: "chess960",
            players: {},
            pgn: "1. e4 *",
          }),
          "",
        ].join("\n"),
    }));
    vi.stubGlobal("fetch", fetchMock);

    const games = await fetchLichessMonthGames("alice", 2026, 9, "lip_token");
    expect(games.map((g) => g.sourceId)).toEqual(["https://lichess.org/a"]);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain("/api/games/user/alice?");
    expect(url).toContain(`since=${new Date(2026, 8, 1).getTime()}`);
    expect(url).toContain("clocks=true");
    expect(init.headers.Authorization).toBe("Bearer lip_token");
  });

  it("asks for a token when Lichess answers 404 anonymously", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: false, status: 404 })),
    );
    await expect(
      fetchLichessMonthGames("alice", 2026, 9),
    ).rejects.toMatchObject({
      needsToken: true,
    });
  });
});
