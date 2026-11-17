import { describe, expect, it } from "vitest";

import {
  applyReviewResult,
  BOX_INTERVAL_DAYS,
  carryOverSchedule,
  extractTacticCards,
  initialScheduleState,
  isDue,
  toQuiz,
} from "@/lib/tactics-notebook";

const DAY_MS = 24 * 60 * 60 * 1000;

describe("initialScheduleState", () => {
  it("is due immediately for a brand new card", () => {
    const now = Date.now();
    const state = initialScheduleState(now);
    expect(state.box).toBe(0);
    expect(state.reviewCount).toBe(0);
    expect(state.nextReviewAt).toBe(now);
    expect(isDue({ ...state }, now)).toBe(true);
  });
});

describe("applyReviewResult", () => {
  it("promotes to the next box and pushes the review date out on success", () => {
    const now = Date.now();
    const card = { box: 0, reviewCount: 0, nextReviewAt: now };
    const updated = applyReviewResult(card, "correct", now);

    expect(updated.box).toBe(1);
    expect(updated.reviewCount).toBe(1);
    expect(updated.lastReviewedAt).toBe(now);
    expect(updated.nextReviewAt).toBe(now + BOX_INTERVAL_DAYS[1] * DAY_MS);
  });

  it("caps out at the highest box instead of growing forever", () => {
    const now = Date.now();
    const maxBox = BOX_INTERVAL_DAYS.length - 1;
    const card = { box: maxBox, reviewCount: 5, nextReviewAt: now };
    const updated = applyReviewResult(card, "correct", now);

    expect(updated.box).toBe(maxBox);
    expect(updated.nextReviewAt).toBe(now + BOX_INTERVAL_DAYS[maxBox] * DAY_MS);
  });

  it("drops straight back to box 0 on a failed/revealed attempt", () => {
    const now = Date.now();
    const card = { box: 3, reviewCount: 4, nextReviewAt: now };
    const updated = applyReviewResult(card, "failed", now);

    expect(updated.box).toBe(0);
    expect(updated.nextReviewAt).toBe(now + BOX_INTERVAL_DAYS[0] * DAY_MS);
  });
});

describe("isDue", () => {
  it("is due when the next review time has passed", () => {
    const now = Date.now();
    expect(isDue({ nextReviewAt: now - 1000 }, now)).toBe(true);
    expect(isDue({ nextReviewAt: now + DAY_MS }, now)).toBe(false);
  });

  it("treats a card with no schedule as due", () => {
    expect(isDue({}, Date.now())).toBe(true);
  });
});

describe("carryOverSchedule", () => {
  it("keeps the fresh card's content but adopts the existing card's progress", () => {
    const freshCard = {
      id: "g1-5-w",
      categoryLabel: "Hanging piece",
      box: 0,
      reviewCount: 0,
      lastReviewedAt: null,
      nextReviewAt: 2000,
      createdAt: 2000,
    };
    const existingCard = {
      id: "g1-5-w",
      box: 3,
      reviewCount: 4,
      lastReviewedAt: 1500,
      nextReviewAt: 9999,
    };

    const merged = carryOverSchedule(freshCard, existingCard);

    expect(merged.categoryLabel).toBe("Hanging piece");
    expect(merged.box).toBe(3);
    expect(merged.reviewCount).toBe(4);
    expect(merged.lastReviewedAt).toBe(1500);
    expect(merged.nextReviewAt).toBe(9999);
  });

  it("passes the fresh card through unchanged when there's no prior card", () => {
    const freshCard = { id: "g2-1-b", box: 0, nextReviewAt: 500 };
    expect(carryOverSchedule(freshCard, undefined)).toBe(freshCard);
  });
});

describe("extractTacticCards — own mistakes only", () => {
  const mistake = (side, moveNum) => ({
    side,
    moveNum,
    isError: true,
    categories: [{ id: "hanging-piece", label: "hung a piece" }],
    bestPv: ["e2e4"],
    refutationPv: [],
    fen: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
    preFen: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
    san: "a3",
    bestSan: "e4",
  });
  const game = {
    id: "g1",
    profileId: "p1",
    headers: { White: "opponent", Black: "Kid123" },
    analysis: { moveSummary: [mistake("w", 3), mistake("b", 5)] },
  };

  it("keeps only the player's side when their account is in the game", () => {
    const cards = extractTacticCards(game, ["kid123"]);
    expect(cards.map((c) => c.side)).toEqual(["b"]);
    expect(cards[0].profileId).toBe("p1");
  });

  it("skips games that don't name the player — never the opponent's side", () => {
    expect(extractTacticCards(game, ["someone-else"])).toEqual([]);
    expect(extractTacticCards(game)).toEqual([]);
  });
});

describe("extractTacticCards — time control", () => {
  const mistake = {
    side: "w",
    moveNum: 1,
    isError: true,
    categories: [{ id: "hanging-piece", label: "hung a piece" }],
    bestPv: ["e2e4"],
    refutationPv: [],
    fen: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
    preFen: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
    san: "a3",
    bestSan: "e4",
  };
  const base = {
    id: "g2",
    headers: { White: "Kid123", Black: "opp", TimeControl: "180+2" },
    analysis: { moveSummary: [{ side: "w" }, { side: "b" }, mistake] },
  };

  it("tags the card with its time control and clock state", () => {
    const [card] = extractTacticCards(
      {
        ...base,
        // White starts ply 2 with 12 s → time trouble in a 3+2.
        pgn: "1. e4 {[%clk 0:00:12]} e5 {[%clk 0:02:00]} 2. a3 {[%clk 0:00:10]}",
      },
      ["kid123"],
    );
    expect(card).toMatchObject({
      timeClass: "blitz",
      timeControl: "3+2",
      timePressure: true,
    });
  });

  it("leaves timePressure null without clock data", () => {
    const [card] = extractTacticCards(base, ["kid123"]);
    expect(card.timePressure).toBeNull();
  });
});

describe("extractTacticCards — opponent's last move", () => {
  const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
  const game = {
    id: "g2",
    headers: { White: "opp", Black: "kid" },
    analysis: {
      moveSummary: [
        {
          side: "w",
          moveNum: 1,
          san: "e4",
          from: "e2",
          to: "e4",
          preFen: START,
        },
        {
          side: "b",
          moveNum: 1,
          san: "f6",
          isError: true,
          categories: [{ id: "hanging-piece", label: "hung" }],
          bestPv: ["e7e5"],
          refutationPv: [],
          preFen: "fen-after-e4",
          fen: START,
        },
      ],
    },
  };

  it("records the opponent's move just before the mistake, for replay", () => {
    const [card] = extractTacticCards(game, ["kid"]);
    expect(card.opponentLastMove).toEqual({
      san: "e4",
      from: "e2",
      to: "e4",
      preFen: START,
      label: "1. e4",
    });
    expect(toQuiz(card).lastMove.label).toBe("1. e4");
  });
});
