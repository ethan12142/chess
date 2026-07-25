import { afterEach, describe, expect, it, vi } from "vitest";

import { fetchArchiveMonths, fetchMonthGames } from "@/lib/chesscom-api";

const jsonResponse = (body, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  json: () => Promise.resolve(body),
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("fetchArchiveMonths", () => {
  it("parses archive URLs into {year, month, url}, most recent first", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        jsonResponse({
          archives: [
            "https://api.chess.com/pub/player/foo/games/2024/01",
            "https://api.chess.com/pub/player/foo/games/2024/02",
          ],
        }),
      ),
    );

    const months = await fetchArchiveMonths("foo");
    expect(months).toEqual([
      {
        year: 2024,
        month: 2,
        url: "https://api.chess.com/pub/player/foo/games/2024/02",
      },
      {
        year: 2024,
        month: 1,
        url: "https://api.chess.com/pub/player/foo/games/2024/01",
      },
    ]);
  });

  it("throws a clear error on 404 (unknown username)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(jsonResponse({}, 404)),
    );

    await expect(fetchArchiveMonths("no-such-user")).rejects.toThrow(
      /找不到這個 Chess\.com 帳號/,
    );
  });
});

describe("fetchMonthGames", () => {
  it("returns the games array for a given year/month, zero-padding the month", async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      jsonResponse({
        games: [{ url: "https://www.chess.com/game/live/1", pgn: "1. e4 e5" }],
      }),
    );
    vi.stubGlobal("fetch", mockFetch);

    const games = await fetchMonthGames("foo", 2024, 1);
    expect(games).toHaveLength(1);
    expect(games[0].pgn).toBe("1. e4 e5");
    expect(mockFetch).toHaveBeenCalledWith(
      "https://api.chess.com/pub/player/foo/games/2024/01",
    );
  });

  it("throws on a non-2xx, non-404 response", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({}, 500)));

    await expect(fetchMonthGames("foo", 2024, 1)).rejects.toThrow(/500/);
  });
});
