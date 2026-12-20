import { describe, expect, it } from "vitest";

import {
  chesscomTournament,
  isGenericEvent,
  lichessTournament,
  roundOf,
  tournamentFromHeaders,
  tournamentOf,
} from "@/lib/tournament-sources";

// Shapes as the sites return them (checked against the live APIs).
const CHESSCOM_SWISS_API =
  "https://api.chess.com/pub/tournament/early-titled-tuesday-blitz-january-07-2025-5338577";
const CHESSCOM_SWISS_HEADER =
  "https://www.chess.com/tournament/live/redirect-to/5338577";
const CHESSCOM_ARENA_API =
  "https://api.chess.com/pub/tournament/bullet-brawl-3897819";
const CHESSCOM_ARENA_HEADER =
  "https://www.chess.com/tournament/live/arena/redirect-to/3897819";

describe("chesscomTournament", () => {
  it("reads a Swiss event's id and name from the API game", () => {
    expect(
      chesscomTournament(CHESSCOM_SWISS_API, CHESSCOM_SWISS_HEADER),
    ).toEqual({
      key: "chess.com:5338577",
      platform: "chess.com",
      id: "5338577",
      name: "Early Titled Tuesday Blitz January 07 2025",
      kind: "swiss",
      apiUrl: CHESSCOM_SWISS_API,
    });
  });

  it("tells an arena by its [Tournament] URL", () => {
    expect(
      chesscomTournament(CHESSCOM_ARENA_API, CHESSCOM_ARENA_HEADER),
    ).toMatchObject({ key: "chess.com:3897819", kind: "arena" });
  });

  it("is null for games outside an event", () => {
    expect(chesscomTournament(undefined, undefined)).toBeNull();
  });
});

describe("lichessTournament", () => {
  const pgn = '[Event "Blitz"]\n[Site "https://lichess.org/game/eegbdRpV"]';

  it("keys a Swiss game by its event id, named by [Event]", () => {
    expect(lichessTournament({ swissTour: { id: "Dewq40pB" }, pgn })).toEqual({
      key: "lichess:swiss:Dewq40pB",
      platform: "lichess",
      id: "Dewq40pB",
      name: "Blitz",
      kind: "swiss",
    });
  });

  it("keys an arena game by its id and name", () => {
    expect(
      lichessTournament({
        arenaTour: { id: "AT2TXw0b", name: "Hourly Bullet Arena" },
        pgn,
      }),
    ).toMatchObject({
      key: "lichess:arena:AT2TXw0b",
      name: "Hourly Bullet Arena",
      kind: "arena",
    });
  });

  it("is null for casual games", () => {
    expect(lichessTournament({ pgn })).toBeNull();
  });
});

describe("tournamentFromHeaders", () => {
  it("finds a Chess.com event from [Tournament] alone", () => {
    expect(
      tournamentFromHeaders({
        Event: "Live Chess",
        Tournament: CHESSCOM_SWISS_HEADER,
      }),
    ).toMatchObject({ key: "chess.com:5338577", kind: "swiss" });
  });

  it("ignores the [Event] sites write for ordinary games", () => {
    for (const event of [
      "Live Chess",
      "Rated blitz game",
      "Casual rapid game",
      "?",
      "",
      "陪練",
    ]) {
      expect(isGenericEvent(event)).toBe(true);
      expect(tournamentFromHeaders({ Event: event })).toBeNull();
    }
  });

  it("groups over-the-board games by event name", () => {
    const a = tournamentFromHeaders({ Event: "2026 冬季盃" }, "manual");
    const b = tournamentFromHeaders({ Event: " 2026  冬季盃 " }, "manual");
    expect(a).toMatchObject({ platform: "manual", kind: "event" });
    expect(a.key).toBe(b.key);
  });

  it("keeps same-named Lichess events on different days apart", () => {
    const day1 = tournamentFromHeaders(
      { Event: "Blitz", UTCDate: "2026.12.20" },
      "lichess",
    );
    const day2 = tournamentFromHeaders(
      { Event: "Blitz", UTCDate: "2026.12.21" },
      "lichess",
    );
    expect(day1.key).not.toBe(day2.key);
  });
});

describe("tournamentOf / roundOf", () => {
  it("prefers the game's own event, and respects being taken out", () => {
    const headers = { Event: "Club Open" };
    expect(tournamentOf({ headers }).name).toBe("Club Open");
    expect(
      tournamentOf({ headers, tournament: { key: "x", name: "Other" } }).name,
    ).toBe("Other");
    expect(tournamentOf({ headers, tournament: null })).toBeNull();
  });

  it("reads a round set by hand, else a numeric [Round]", () => {
    expect(roundOf({ round: 4, headers: { Round: "2" } })).toBe(4);
    expect(roundOf({ headers: { Round: "3.1" } })).toBe(3);
    expect(roundOf({ headers: { Round: "-" } })).toBeNull();
  });
});
