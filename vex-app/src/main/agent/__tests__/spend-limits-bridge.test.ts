/**
 * The spending-limits push: a fresh, validated view to every window after a
 * limits or ledger change, at most once every 250ms, reads never overlapping.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SpendLimitsView } from "@shared/schemas/spend-limits.js";

vi.mock("../../logger/index.js", () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock("electron", () => ({ BrowserWindow: { getAllWindows: () => [] } }));

const { setupSpendLimitsBridge, SPEND_LIMITS_BROADCAST_INTERVAL_MS } = await import("../spend-limits-bridge.js");
const { EV } = await import("@shared/ipc/channels.js");

let listener: (() => void) | null;
let unsubscribed: number;
let sent: Array<{ channel: string; payload: unknown }>;
let reads: number;
let used: number;

function view(): SpendLimitsView {
  return { perTradeUsd: 100, dailyUsd: 500, paused: false, usedLast24hUsd: used, confirmedAt: null, revision: 1 };
}

function mount(readView: () => Promise<SpendLimitsView> = async () => {
  reads += 1;
  return view();
}) {
  return setupSpendLimitsBridge({
    subscribe: (next) => {
      listener = next;
      return () => {
        unsubscribed += 1;
        listener = null;
      };
    },
    readView,
    broadcast: (channel, payload) => sent.push({ channel, payload }),
    now: () => Date.now(),
    setTimer: (run, ms) => setTimeout(run, ms),
    clearTimer: (timer) => clearTimeout(timer),
  });
}

function signal(): void {
  if (listener === null) throw new Error("the bridge is not subscribed");
  listener();
}

beforeEach(() => {
  vi.useFakeTimers();
  listener = null;
  unsubscribed = 0;
  sent = [];
  reads = 0;
  used = 0;
});

afterEach(() => {
  vi.useRealTimers();
});

describe("spend limits bridge", () => {
  it("broadcasts a fresh view to every window on the first signal", async () => {
    mount();
    used = 42;
    signal();
    await vi.advanceTimersByTimeAsync(0);
    expect(sent).toEqual([{ channel: EV.settings.spendLimitsChanged, payload: view() }]);
  });

  it("coalesces a burst into at most one broadcast every 250ms", async () => {
    mount();
    signal();
    await vi.advanceTimersByTimeAsync(0);
    for (let i = 0; i < 10; i += 1) {
      signal();
      await vi.advanceTimersByTimeAsync(10);
    }
    expect(sent).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(SPEND_LIMITS_BROADCAST_INTERVAL_MS);
    expect(sent).toHaveLength(2);
    expect(reads).toBe(2);
    await vi.advanceTimersByTimeAsync(SPEND_LIMITS_BROADCAST_INTERVAL_MS * 4);
    expect(sent).toHaveLength(2);
  });

  it("never overlaps reads: a signal during a slow read waits for it", async () => {
    let release: (() => void) | null = null;
    let inFlight = 0;
    let maxInFlight = 0;
    mount(async () => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      inFlight -= 1;
      return view();
    });
    signal();
    await vi.advanceTimersByTimeAsync(0);
    signal();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(sent).toHaveLength(0);
    const finish = (): void => {
      if (release === null) throw new Error("no read in flight");
      release();
    };
    finish();
    await vi.advanceTimersByTimeAsync(SPEND_LIMITS_BROADCAST_INTERVAL_MS);
    finish();
    await vi.advanceTimersByTimeAsync(0);
    expect(sent).toHaveLength(2);
    expect(maxInFlight).toBe(1);
  });

  it("drops an off-contract view and a failed read, and keeps listening", async () => {
    let call = 0;
    mount(async () => {
      call += 1;
      if (call === 1) return { ...view(), revision: 0 };
      if (call === 2) throw new Error("db down");
      return view();
    });
    signal();
    await vi.advanceTimersByTimeAsync(SPEND_LIMITS_BROADCAST_INTERVAL_MS);
    signal();
    await vi.advanceTimersByTimeAsync(SPEND_LIMITS_BROADCAST_INTERVAL_MS);
    expect(sent).toEqual([]);
    signal();
    await vi.advanceTimersByTimeAsync(SPEND_LIMITS_BROADCAST_INTERVAL_MS);
    expect(sent).toHaveLength(1);
  });

  it("teardown unsubscribes and cancels a pending broadcast", async () => {
    const teardown = mount();
    signal();
    await vi.advanceTimersByTimeAsync(0);
    signal();
    teardown();
    await vi.advanceTimersByTimeAsync(SPEND_LIMITS_BROADCAST_INTERVAL_MS * 2);
    expect(sent).toHaveLength(1);
    expect(unsubscribed).toBe(1);
  });
});
