/**
 * What counts as widening authority, what a limit may be, and the audit rows
 * a change writes (contract rule 6).
 */

import { describe, expect, it } from "vitest";
import { spendLimitValueIssue } from "@shared/schemas/spend-limits.js";
import {
  changeWidens,
  describeLimits,
  invalidLimit,
  limitWidens,
  limitsAuditEvent,
  pauseAuditEvent,
} from "../policy.js";

const BASE = { perTradeUsd: 100, dailyUsd: 500, paused: false };

describe("widening", () => {
  it("raising a limit widens", () => {
    expect(limitWidens(100, 100.01)).toBe(true);
    expect(changeWidens(BASE, { ...BASE, perTradeUsd: 200 })).toBe(true);
    expect(changeWidens(BASE, { ...BASE, dailyUsd: 501 })).toBe(true);
  });

  it("turning a limit off widens", () => {
    expect(limitWidens(100, null)).toBe(true);
    expect(changeWidens(BASE, { ...BASE, perTradeUsd: null })).toBe(true);
    expect(changeWidens(BASE, { ...BASE, dailyUsd: null })).toBe(true);
  });

  it("turning Pause all off widens", () => {
    expect(changeWidens({ ...BASE, paused: true }, BASE)).toBe(true);
  });

  it("lowering, keeping, turning a limit on and pausing do not widen", () => {
    expect(changeWidens(BASE, { ...BASE, perTradeUsd: 50 })).toBe(false);
    expect(changeWidens(BASE, { ...BASE, dailyUsd: 0 })).toBe(false);
    expect(changeWidens(BASE, BASE)).toBe(false);
    expect(changeWidens({ ...BASE, perTradeUsd: null }, BASE)).toBe(false);
    expect(changeWidens(BASE, { ...BASE, paused: true })).toBe(false);
    expect(limitWidens(null, null)).toBe(false);
  });

  it("one widening limit is enough, even when the other is lowered", () => {
    expect(changeWidens(BASE, { ...BASE, perTradeUsd: 10, dailyUsd: 1000 })).toBe(true);
  });
});

describe("limit values", () => {
  it("accepts off, zero, cents and the maximum", () => {
    for (const value of [null, 0, 0.01, 0.29, 99.99, 1_000_000]) {
      expect(spendLimitValueIssue(value)).toBeNull();
    }
  });

  it("refuses negative, too large, non-finite and sub-cent values", () => {
    expect(spendLimitValueIssue(-0.01)).toBe("negative");
    expect(spendLimitValueIssue(1_000_000.01)).toBe("too_large");
    expect(spendLimitValueIssue(Number.POSITIVE_INFINITY)).toBe("not_finite");
    expect(spendLimitValueIssue(Number.NaN)).toBe("not_finite");
    expect(spendLimitValueIssue(1.005)).toBe("sub_cent");
    expect(spendLimitValueIssue(0.001)).toBe("sub_cent");
  });

  it("names the first invalid field", () => {
    expect(invalidLimit({ perTradeUsd: -1, dailyUsd: 2_000_000 })).toBe("perTradeUsd");
    expect(invalidLimit({ perTradeUsd: 1, dailyUsd: 2_000_000 })).toBe("dailyUsd");
    expect(invalidLimit({ perTradeUsd: null, dailyUsd: null })).toBeNull();
  });
});

describe("audit rows", () => {
  const before = { ...BASE, confirmedAt: "2026-12-14T00:00:00.000Z" };

  it("a limits change carries both values and the re-auth used, inside the 64-character state", () => {
    const event = limitsAuditEvent(before, { ...before, perTradeUsd: 250.5, dailyUsd: null }, "password");
    expect(event).toEqual({
      entityType: "spend_limits",
      entityId: "spend_limits",
      action: "changed",
      from: "per trade $100, per day $500",
      to: "per trade $250.50, per day off",
      actor: "user",
      details: { reason: "reauth_password" },
    });
    expect(describeLimits({ perTradeUsd: 999_999.99, dailyUsd: 999_999.99 }).length).toBeLessThanOrEqual(64);
  });

  it("a narrowing change says no re-auth was used", () => {
    expect(limitsAuditEvent(before, { ...before, perTradeUsd: 50 }, null)?.details).toEqual({ reason: "no_reauth" });
  });

  it("a first confirmation without a change is accepted, and a no-op writes nothing", () => {
    const unconfirmed = { ...before, confirmedAt: null };
    expect(limitsAuditEvent(unconfirmed, before, null)).toEqual({
      entityType: "spend_limits",
      entityId: "spend_limits",
      action: "accepted",
      actor: "user",
      details: { value: "per trade $100, per day $500", reason: "no_reauth" },
    });
    expect(limitsAuditEvent(before, before, null)).toBeNull();
  });

  it("Pause all on and off", () => {
    expect(pauseAuditEvent(false, true, null)).toMatchObject({ action: "paused", details: { reason: "no_reauth" } });
    expect(pauseAuditEvent(true, false, "biometric")).toMatchObject({
      action: "resumed",
      details: { reason: "reauth_biometric" },
    });
    expect(pauseAuditEvent(true, true, null)).toBeNull();
  });
});
