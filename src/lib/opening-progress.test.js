import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/cloud-sync", () => ({
  kvChanged: () => {},
  registerSyncedKeys: () => {},
}));

const {
  branchCoverage,
  branchLabel,
  cardAt,
  cardBranch,
  FIRST_MOVES_BRANCH,
  daysUntilDue,
  dueCards,
  emptyPresetProgress,
  isMastered,
  onTargetPath,
  pickReviewTarget,
  positionKey,
  progressSummary,
  recordCorrect,
  recordMistake,
  recordSession,
  steerMove,
  upsertSession,
} = await import("@/lib/opening-progress");

const DAY = 24 * 60 * 60 * 1000;
const FEN = "rnbqkbnr/ppp2ppp/4p3/3p4/2PP4/8/PP2PPPP/RNBQKBNR w KQkq - 0 3";
const LINE = ["d4", "d5", "c4", "e6"];

const withMistake = (now = 0) =>
  recordMistake(emptyPresetProgress(), {
    fen: FEN,
    line: LINE,
    wrongSan: "e4",
    bestSan: "Nc3",
    now,
  });

describe("positionKey", () => {
  it("ignores move counters", () => {
    expect(positionKey(FEN)).toBe(positionKey(FEN.replace("0 3", "4 9")));
  });
});

describe("cards", () => {
  it("creates a due card on a mistake and resets it on a repeat", () => {
    let progress = withMistake(100);
    const card = cardAt(progress, FEN);
    expect(card).toMatchObject({ misses: 1, streak: 0, due: 100 });
    expect(card.line).toEqual(LINE);

    progress = recordCorrect(progress, { fen: FEN, now: 200 }).progress;
    progress = recordMistake(progress, {
      fen: FEN,
      line: LINE,
      wrongSan: "g4",
      bestSan: "Nc3",
      now: 300,
    });
    expect(cardAt(progress, FEN)).toMatchObject({
      misses: 2,
      streak: 0,
      due: 300,
      createdAt: 100,
      wrongSans: ["e4", "g4"],
    });
  });

  it("spaces reviews out after correct answers", () => {
    let progress = withMistake(0);
    const dues = [];
    for (let index = 0; index < 6; index += 1) {
      const result = recordCorrect(progress, { fen: FEN, now: 0 });
      progress = result.progress;
      dues.push(result.card.due / DAY);
    }
    expect(dues).toEqual([1, 3, 7, 21, 60, 60]);
    expect(isMastered(cardAt(progress, FEN))).toBe(true);
  });

  it("leaves positions without a card alone", () => {
    const progress = emptyPresetProgress();
    expect(recordCorrect(progress, { fen: FEN }).card).toBeNull();
  });

  it("lists due cards and days until due", () => {
    const progress = recordCorrect(withMistake(0), {
      fen: FEN,
      now: 0,
    }).progress;
    expect(dueCards(progress, DAY / 2)).toHaveLength(0);
    expect(dueCards(progress, DAY)).toHaveLength(1);
    expect(daysUntilDue(cardAt(progress, FEN), DAY / 2)).toBe(1);
  });
});

describe("steering", () => {
  const card = { line: LINE };

  it("follows the card's line while the game matches it", () => {
    expect(steerMove(card, ["d4", "d5", "c4"])).toBe("e6");
    expect(steerMove(card, ["d4", "d5", "Nf3"])).toBeNull();
    expect(steerMove(card, LINE)).toBeNull();
    expect(steerMove(null, [])).toBeNull();
  });

  it("only targets due cards that extend the preset line", () => {
    const progress = withMistake(0);
    expect(
      pickReviewTarget(progress, ["d4", "d5", "c4"], {
        now: 1,
        random: () => 0,
      }),
    ).toMatchObject({ line: LINE });
    expect(
      pickReviewTarget(progress, ["e4"], { now: 1, random: () => 0 }),
    ).toBeNull();
    expect(
      pickReviewTarget(progress, ["d4"], { now: 1, random: () => 0.99 }),
    ).toBeNull();
  });
});

describe("branchLabel", () => {
  const line = ["d4", "d5", "c4", "e6", "Nc3", "Nf6"];

  it("is the opponent's first reply when the opponent moves first", () => {
    expect(branchLabel(line, 3, "white")).toBe("2...e6");
  });

  it("includes the player's move when the player moves first", () => {
    expect(branchLabel(line, 3, "black")).toBe("2...e6 3.Nc3");
    expect(branchLabel(line, 0, "white")).toBe("1.d4 1...d5");
  });
});

describe("sessions", () => {
  it("summarises games, cards and coverage", () => {
    let progress = withMistake(0);
    for (const [branch, passed] of [
      ["2...e6", true],
      ["2...e6", false],
      ["2...dxc4", true],
    ]) {
      progress = recordSession(progress, {
        at: 0,
        branch,
        playerCp: 0,
        passed,
        mistakes: 0,
        review: false,
      });
    }
    expect(progressSummary(progress, 1)).toEqual({
      games: 3,
      passRate: 2 / 3,
      cards: 1,
      due: 1,
      mastered: 0,
    });
    expect(branchCoverage(progress)).toEqual([
      { branch: "2...e6", games: 2, passed: 1 },
      { branch: "2...dxc4", games: 1, passed: 1 },
    ]);
  });
});

describe("cardBranch", () => {
  it("groups a card under the opponent's first reply", () => {
    const card = { line: ["d4", "d5", "c4", "e6", "Nc3", "Nf6"] };
    expect(cardBranch(card, 3, "white")).toBe("2...e6");
  });

  it("puts cards before any reply in the first-moves group", () => {
    expect(cardBranch({ line: ["d4", "d5", "c4"] }, 3, "white")).toBe(
      FIRST_MOVES_BRANCH,
    );
    // Player moves first after the preset: their move alone isn't a branch.
    expect(cardBranch({ line: ["e4", "e5"] }, 2, "white")).toBe(
      FIRST_MOVES_BRANCH,
    );
    expect(cardBranch({ line: ["e4", "e5", "Nf3"] }, 2, "white")).toBe(
      FIRST_MOVES_BRANCH,
    );
  });

  it("labels a black preset's branch with the reply to the player's move", () => {
    const line = ["d4", "d5", "c4", "e6", "Nc3"];
    expect(cardBranch({ line }, 4, "black")).toBe("3.Nc3");
  });
});

describe("pickReviewTarget with several due cards", () => {
  it("can pick any due card, not only the oldest", () => {
    let progress = withMistake(0);
    const otherLine = ["d4", "d5", "c4", "c6"];
    const otherFen =
      "rnbqkbnr/pp2pppp/2p5/3p4/2PP4/8/PP2PPPP/RNBQKBNR w KQkq - 0 3";
    progress = recordMistake(progress, {
      fen: otherFen,
      line: otherLine,
      wrongSan: "e4",
      bestSan: "Nf3",
      now: 1,
    });
    const rolls = [0, 0.9];
    const picked = pickReviewTarget(progress, ["d4", "d5", "c4"], {
      now: 2,
      random: () => rolls.shift(),
    });
    expect(picked.line).toEqual(otherLine);
  });
});

describe("onTargetPath", () => {
  const target = { line: ["d4", "d5", "c4", "e6"] };
  it("is true while the game follows the card's line, up to its position", () => {
    expect(onTargetPath(target, ["d4", "d5"])).toBe(true);
    expect(onTargetPath(target, ["d4", "d5", "c4", "e6"])).toBe(true);
  });
  it("is false after leaving the line, past it, or with no target", () => {
    expect(onTargetPath(target, ["d4", "Nf6"])).toBe(false);
    expect(onTargetPath(target, ["d4", "d5", "c4", "e6", "Nc3"])).toBe(false);
    expect(onTargetPath(null, ["d4"])).toBe(false);
  });
});

describe("upsertSession", () => {
  it("replaces the game's earlier session, or appends when it's gone", () => {
    let progress = recordSession(emptyPresetProgress(), { at: 1, passed: false });
    progress = recordSession(progress, { at: 2, passed: false });
    const replaced = upsertSession(progress, 1, { at: 3, passed: true });
    expect(replaced.sessions.map((entry) => entry.at)).toEqual([3, 2]);
    const appended = upsertSession(progress, 99, { at: 4, passed: true });
    expect(appended.sessions.map((entry) => entry.at)).toEqual([1, 2, 4]);
    const first = upsertSession(progress, null, { at: 5, passed: true });
    expect(first.sessions).toHaveLength(3);
  });
});
