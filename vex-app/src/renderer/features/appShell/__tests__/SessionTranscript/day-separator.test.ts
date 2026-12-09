/**
 * The day line's arithmetic (`SessionTranscript/daySeparator.ts`): a chat
 * draws day lines only when its loaded rows span more than one local day
 * (VEX Cloud's `LiveThread` `dated`).
 */

import { describe, expect, it } from "vitest";
import {
  crossesLocalDay,
  spansLocalDays,
} from "../../SessionTranscript/daySeparator.js";

const at = (createdAt: string): { readonly createdAt: string } => ({ createdAt });

describe("spansLocalDays", () => {
  it("is false for no rows, one row, and rows held in one local day", () => {
    expect(spansLocalDays([])).toBe(false);
    expect(spansLocalDays([at("2026-08-05T10:00:00")])).toBe(false);
    expect(
      spansLocalDays([at("2026-08-05T00:00:01"), at("2026-08-05T12:00:00"), at("2026-08-05T23:59:59")]),
    ).toBe(false);
  });

  it("is true when the first loaded day and the last row's day differ", () => {
    expect(spansLocalDays([at("2026-08-04T23:59:00"), at("2026-08-05T00:01:00")])).toBe(true);
    // Earlier pages are prepended: the first row is the oldest loaded.
    expect(
      spansLocalDays([at("2026-07-30T09:00:00"), at("2026-08-05T09:00:00"), at("2026-08-05T09:05:00")]),
    ).toBe(true);
  });

  it("skips unparseable stamps on either end", () => {
    expect(spansLocalDays([at("not a date"), at("2026-08-05T10:00:00")])).toBe(false);
    expect(
      spansLocalDays([at("garbage"), at("2026-08-04T10:00:00"), at("2026-08-05T10:00:00"), at("")]),
    ).toBe(true);
  });

  it("agrees with the day change between two rows", () => {
    expect(crossesLocalDay("2026-08-04T23:59:00", "2026-08-05T00:01:00")).toBe(true);
    expect(crossesLocalDay("2026-08-05T00:01:00", "2026-08-05T23:59:00")).toBe(false);
  });
});
