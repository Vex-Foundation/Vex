import { describe, expect, it } from "vitest";
import { usMarketOpen, usMarketWords } from "../StocksFilter.js";

describe("usMarketOpen", () => {
  it.each([
    ["Monday 10:00 New York (winter)", Date.UTC(2026, 11, 7, 15, 0), true],
    ["Monday 09:29 New York", Date.UTC(2026, 11, 7, 14, 29), false],
    ["Monday 09:30 New York", Date.UTC(2026, 11, 7, 14, 30), true],
    ["Monday 15:59 New York", Date.UTC(2026, 11, 7, 20, 59), true],
    ["Monday 16:00 New York", Date.UTC(2026, 11, 7, 21, 0), false],
    ["Saturday noon New York", Date.UTC(2026, 11, 12, 17, 0), false],
    ["Wednesday 09:30 New York (summer)", Date.UTC(2026, 6, 15, 13, 30), true],
  ])("%s", (_name, ms, open) => {
    expect(usMarketOpen(ms)).toBe(open);
  });

  it("says regular hours, since holidays are not known", () => {
    expect(usMarketWords(Date.UTC(2026, 11, 7, 15, 0))).toBe("US market open (regular hours)");
    expect(usMarketWords(Date.UTC(2026, 11, 12, 17, 0))).toContain("closed (regular hours)");
  });
});
