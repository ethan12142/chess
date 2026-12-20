import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  buildTournament,
  coverageWarning,
  groupTournaments,
  loadTournamentMeta,
  performanceRating,
  saveTournamentMeta,
} from "@/lib/tournaments";

let storage;
beforeEach(() => {
  storage = new Map();
  vi.stubGlobal("localStorage", {
    getItem: (key) => (storage.has(key) ? storage.get(key) : null),
    setItem: (key, value) => storage.set(key, String(value)),
    removeItem: (key) => storage.delete(key),
  });
});
afterEach(() => vi.unstubAllGlobals());

const SWISS = {
  key: "lichess:swiss:Dewq40pB",
  platform: "lichess",
  id: "Dewq40pB",
  name: "Blitz",
  kind: "swiss",
};

// A summarizeArchivedGame-like row.
const row = (
  id,
  time,
  result,
  { round, opponentElo = "1500", accuracy = 80 } = {},
) => ({
  id,
  playedAt: new Date(2026, 11, 20),
  result,
  myColor: "w",
  opponent: `opp-${id}`,
  opponentElo,
  myAccuracy: accuracy,
  game: {
    id,
    tournament: SWISS,
    ...(round && { round }),
    headers: { UTCTime: time },
  },
});

describe("buildTournament", () => {
  it("numbers rounds by time of day, then marks what's missing", () => {
    const t = buildTournament(
      SWISS,
      [row("b", "16:20:00", "loss"), row("a", "16:00:00", "win")],
      {
        totalRounds: 4,
        entries: [{ round: 4, result: "draw", opponentElo: 1700 }],
      },
    );
    expect(t.rounds.map((r) => [r.round, r.status])).toEqual([
      [1, "game"],
      [2, "game"],
      [3, "missing"],
      [4, "result"],
    ]);
    expect(t.rounds[0].games[0].id).toBe("a");
    expect(t.score).toBe(1.5);
    expect(t.played).toBe(3);
    expect(t.record).toEqual({ win: 1, draw: 1, loss: 1 });
    expect(t.coverage).toMatchObject({
      rounds: 4,
      withMoves: 2,
      resultOnly: 1,
      missing: 1,
      wins: 1,
      winsWithMoves: 1,
    });
  });

  it("keeps rounds set by hand and fills the rest around them", () => {
    const t = buildTournament(SWISS, [
      row("a", "16:00:00", "win", { round: 2 }),
      row("b", "16:20:00", "win"),
    ]);
    expect(t.rounds.map((r) => r.games[0]?.id)).toEqual(["b", "a"]);
  });

  it("lists arena games in order, without rounds", () => {
    const t = buildTournament({ ...SWISS, kind: "arena" }, [
      row("a", "16:00:00", "win"),
      row("b", "16:05:00", "loss"),
    ]);
    expect(t.isArena).toBe(true);
    expect(t.totalRounds).toBe(2);
    expect(coverageWarning(t)).toBeNull();
  });
});

describe("performanceRating", () => {
  it("is the average opponent plus 400 × (W − L) / N", () => {
    expect(
      performanceRating([
        { result: "win", opponentElo: 1600 },
        { result: "win", opponentElo: 1400 },
        { result: "draw", opponentElo: 1500 },
        { result: "loss", opponentElo: 1500 },
      ]),
    ).toBe(1600);
    expect(
      performanceRating([{ result: "win", opponentElo: null }]),
    ).toBeNull();
  });
});

describe("coverageWarning", () => {
  it("warns when wins weren't recorded", () => {
    const t = buildTournament(SWISS, [row("a", "16:00:00", "loss")], {
      totalRounds: 3,
      entries: [
        { round: 2, result: "win" },
        { round: 3, result: "win" },
      ],
    });
    expect(coverageWarning(t)).toContain("3 輪裡有 1 局有棋譜");
    expect(coverageWarning(t)).toContain("2 場勝局只有 0 局有棋譜");
  });
});

describe("groupTournaments", () => {
  it("groups by event, and lists events that exist only as extras", () => {
    const casual = {
      ...row("c", "10:00:00", "win"),
      game: { id: "c", headers: { Event: "Live Chess" } },
    };
    const events = groupTournaments(
      [row("a", "16:00:00", "win"), row("b", "16:20:00", "draw"), casual],
      { "event:冬季盃": { name: "冬季盃", totalRounds: 5, createdAt: 1 } },
    );
    expect(events.map((e) => [e.name, e.gameCount])).toEqual([
      ["Blitz", 2],
      ["冬季盃", 0],
    ]);
    expect(events[1].rounds).toHaveLength(5);
  });
});

describe("tournament extras", () => {
  it("are kept per profile", () => {
    saveTournamentMeta("p1", "k", { totalRounds: 7 });
    saveTournamentMeta("p2", "k", { totalRounds: 9 });
    expect(loadTournamentMeta("p1").k.totalRounds).toBe(7);
    saveTournamentMeta("p1", "k", null);
    expect(loadTournamentMeta("p1")).toEqual({});
    expect(loadTournamentMeta("p2").k.totalRounds).toBe(9);
  });
});
