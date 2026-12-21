import { describe, expect, it } from "vitest";

import { localDateKey } from "@/lib/dates";

describe("localDateKey", () => {
  it("keeps the local calendar day, whatever the time zone", () => {
    expect(localDateKey(new Date(2026, 11, 13))).toBe("2026-12-13");
    expect(localDateKey(new Date(2026, 0, 5, 23, 59))).toBe("2026-01-05");
  });
});
