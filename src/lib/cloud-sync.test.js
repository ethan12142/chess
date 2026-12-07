import { describe, expect, it } from "vitest";

import { planMerge } from "@/lib/cloud-sync";

const row = (id, updated_at, extra = {}) => ({
  id,
  updated_at,
  deleted: false,
  data: { id, _mtime: updated_at, ...extra },
  ...extra,
});
const map = (items) => new Map(items.map((item) => [item.id, item]));

describe("planMerge", () => {
  it("pulls remote records missing locally", () => {
    const plan = planMerge(new Map(), map([row("a", 5)]));
    expect(plan.localPuts.map((r) => r.id)).toEqual(["a"]);
    expect(plan.upserts).toEqual([]);
  });

  it("pushes local records missing remotely, including legacy ones without _mtime", () => {
    const plan = planMerge(
      map([{ id: "a" }, { id: "b", _mtime: 3 }]),
      new Map(),
    );
    expect(plan.upserts.map((r) => r.id)).toEqual(["a", "b"]);
    expect(plan.localPuts).toEqual([]);
  });

  it("newer side wins", () => {
    const local = map([
      { id: "old", _mtime: 1 },
      { id: "new", _mtime: 9 },
    ]);
    const remote = map([row("old", 5), row("new", 5)]);
    const plan = planMerge(local, remote);
    expect(plan.localPuts.map((r) => r.id)).toEqual(["old"]);
    expect(plan.upserts.map((r) => r.id)).toEqual(["new"]);
  });

  it("equal timestamps change nothing", () => {
    const plan = planMerge(map([{ id: "a", _mtime: 5 }]), map([row("a", 5)]));
    expect(plan).toEqual({
      localPuts: [],
      localDeletes: [],
      upserts: [],
      tombstones: [],
    });
  });

  it("applies a newer remote tombstone locally", () => {
    const remote = map([{ id: "a", deleted: true, data: null, updated_at: 9 }]);
    const plan = planMerge(map([{ id: "a", _mtime: 5 }]), remote);
    expect(plan.localDeletes).toEqual(["a"]);
  });

  it("re-uploads a local record edited after the remote tombstone", () => {
    const remote = map([{ id: "a", deleted: true, data: null, updated_at: 5 }]);
    const plan = planMerge(map([{ id: "a", _mtime: 9 }]), remote);
    expect(plan.localDeletes).toEqual([]);
    expect(plan.upserts.map((r) => r.id)).toEqual(["a"]);
  });

  it("ignores remote tombstones for records we never had", () => {
    const remote = map([{ id: "a", deleted: true, data: null, updated_at: 5 }]);
    const plan = planMerge(new Map(), remote);
    expect(plan.localPuts).toEqual([]);
    expect(plan.localDeletes).toEqual([]);
  });

  it("pending local deletes become tombstones and block re-download", () => {
    const plan = planMerge(new Map(), map([row("a", 99)]), new Set(["a"]));
    expect(plan.localPuts).toEqual([]);
    expect(plan.tombstones).toEqual(["a"]);
  });
});
