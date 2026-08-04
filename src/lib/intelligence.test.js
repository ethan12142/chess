import { Chess } from "chess.js";
import { describe, expect, it } from "vitest";

import { detectFork } from "@/lib/intelligence";

describe("detectFork", () => {
  it("does not flag a fork when the only extra target is a defended piece (check + defended piece)", () => {
    // White knight on c7 checks the king on e8 and also attacks the rook on
    // a8 — but the rook is defended by the queen on a4 along the a-file, so
    // capturing it after the king moves just trades the knight for nothing.
    const fen = "r3k3/2N5/8/8/q7/8/8/4K3 w - - 0 1";
    expect(detectFork(new Chess(fen), "w", "c7")).toBeNull();
  });

  it("does not flag a fork when both attacked pieces are defended", () => {
    const fen = "4k3/8/4p3/1p1b4/n7/8/8/3Q2K1 w - - 0 1";
    expect(detectFork(new Chess(fen), "w", "d1")).toBeNull();
  });

  it("flags a genuine fork when both attacked pieces are undefended", () => {
    const fen = "4k3/8/8/3b4/n7/8/8/3Q2K1 w - - 0 1";
    const fork = detectFork(new Chess(fen), "w", "d1");
    expect(fork).not.toBeNull();
    expect(fork.targets.map((t) => t.piece).sort()).toEqual(["b", "n"]);
  });

  it("still flags a royal fork (check + undefended piece)", () => {
    const fen = "r3k3/2N5/8/8/8/8/8/4K3 w - - 0 1";
    const fork = detectFork(new Chess(fen), "w", "c7");
    expect(fork).not.toBeNull();
    expect(fork.targets.map((t) => t.piece).sort()).toEqual(["k", "r"]);
  });
});
