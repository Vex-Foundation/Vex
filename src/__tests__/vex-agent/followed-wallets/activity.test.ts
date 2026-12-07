import { describe, expect, it } from "vitest";

import {
  activityCountText,
  countNewActivity,
  type ActivityItem,
  type ActivityPage,
} from "@vex-agent/followed-wallets/activity.js";

function evm(ids: readonly string[], hasMore = false, direction: ActivityItem["direction"] = "sent"): ActivityPage {
  return { items: ids.map((id) => ({ id, pending: false, direction })), hasMore, boundedByCursor: false };
}

function sol(ids: readonly string[], hasMore = false): ActivityPage {
  return { items: ids.map((id) => ({ id, pending: false, direction: null })), hasMore, boundedByCursor: true };
}

const fifty = (prefix: string): string[] => Array.from({ length: 50 }, (_, i) => `${prefix}${i}`);

describe("countNewActivity", () => {
  it("stores the newest as the cursor on the first read and reports nothing", () => {
    expect(countNewActivity(null, evm(["c", "b", "a"]))).toEqual({ kind: "first_read", cursor: "c" });
    expect(countNewActivity(null, sol(["s2", "s1"]))).toEqual({ kind: "first_read", cursor: "s2" });
    expect(countNewActivity(null, evm([]))).toEqual({ kind: "first_read", cursor: null });
  });

  it("reports nothing when the newest is still the cursor, or a bounded page is empty", () => {
    expect(countNewActivity("c", evm(["c", "b", "a"]))).toEqual({ kind: "unchanged" });
    expect(countNewActivity("s2", sol([]))).toEqual({ kind: "unchanged" });
  });

  it("counts back to the cursor on an unbounded page, with the newest's direction", () => {
    expect(countNewActivity("b", evm(["e", "d", "c", "b", "a"], true, "received"))).toEqual({
      kind: "activity",
      latest: "e",
      count: 3,
      capped: false,
      direction: "received",
    });
  });

  it("counts every item of a bounded page, with no direction on Solana", () => {
    expect(countNewActivity("s1", sol(["s4", "s3", "s2"]))).toEqual({
      kind: "activity",
      latest: "s4",
      count: 3,
      capped: false,
      direction: null,
    });
  });

  it("reports 50+ when the cursor is past a full page", () => {
    expect(countNewActivity("old", evm(fifty("x"), true))).toMatchObject({ kind: "activity", count: 50, capped: true });
    expect(countNewActivity("old", sol(fifty("s"), true))).toMatchObject({ kind: "activity", count: 50, capped: true });
  });

  it("counts a short page whose cursor vanished as all new, not 50+", () => {
    expect(countNewActivity("gone", evm(["c", "b", "a"], false))).toMatchObject({ count: 3, capped: false });
  });

  it("skips pending transactions for the cursor and the count", () => {
    const page: ActivityPage = {
      items: [
        { id: "p", pending: true, direction: "sent" },
        { id: "c", pending: false, direction: "self" },
        { id: "b", pending: false, direction: "sent" },
      ],
      hasMore: false,
      boundedByCursor: false,
    };
    expect(countNewActivity(null, page)).toEqual({ kind: "first_read", cursor: "c" });
    expect(countNewActivity("c", page)).toEqual({ kind: "unchanged" });
    expect(countNewActivity("b", page)).toEqual({ kind: "activity", latest: "c", count: 1, capped: false, direction: "self" });
  });

  it("reports a wallet's first transactions as news after an empty read", () => {
    expect(countNewActivity(null, evm(["b", "a"]), true)).toEqual({
      kind: "activity",
      latest: "b",
      count: 2,
      capped: false,
      direction: "sent",
    });
    expect(countNewActivity(null, evm([]), true)).toEqual({ kind: "unchanged" });
  });
});

describe("activityCountText", () => {
  it("words a count or a lower bound", () => {
    expect(activityCountText(3, false)).toBe("3");
    expect(activityCountText(50, true)).toBe("50+");
  });
});
