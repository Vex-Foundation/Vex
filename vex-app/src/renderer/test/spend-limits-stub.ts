/**
 * The spending limits' bridge members for renderer tests that mount the
 * shell's header (its PAUSE ALL cell reads them) or Settings > Spending: a
 * confirmed $100 / $500 that nobody changes, and a live subscription that
 * never fires. A suite about the limits themselves builds its own mocks.
 */

import type { Result } from "@shared/ipc/result.js";
import type { SpendLimitsView } from "@shared/schemas/spend-limits.js";

export const STUB_SPEND_LIMITS: SpendLimitsView = {
  perTradeUsd: 100,
  dailyUsd: 500,
  paused: false,
  usedLast24hUsd: 0,
  confirmedAt: "2026-12-01T10:00:00.000Z",
  revision: 1,
};

export interface SpendLimitsSettingsStub {
  readonly getSpendLimits: () => Promise<Result<SpendLimitsView>>;
  readonly onSpendLimitsChanged: (cb: (view: SpendLimitsView) => void) => () => void;
}

/** `view` may be a function, read on every call, for a suite that changes it per test. */
export function spendLimitsSettingsStub(
  view: SpendLimitsView | (() => SpendLimitsView) = STUB_SPEND_LIMITS,
): SpendLimitsSettingsStub {
  const read = typeof view === "function" ? view : () => view;
  return {
    getSpendLimits: () => Promise.resolve({ ok: true, data: read() }),
    onSpendLimitsChanged: () => () => undefined,
  };
}
