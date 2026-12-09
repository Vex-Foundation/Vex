/**
 * The overview poll: one read at a time, the next armed only when the last
 * settles, nothing after unmount, and no new read while the window is hidden.
 */

import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Result } from "@shared/ipc/result.js";
import type { AbortableInvocation } from "@shared/types/bridge/common.js";
import { OVERVIEW_POLL_MS, OVERVIEW_READ_CUT_OFF, useOverviewPoll } from "../market-overview.js";

interface Pending {
  readonly resolve: (value: Result<string>) => void;
  readonly reject: () => void;
  cancelled: boolean;
}

function fakeReader() {
  const pending: Pending[] = [];
  let open = 0;
  let maxOpen = 0;
  const read = vi.fn((): AbortableInvocation<string> => {
    let resolve: (value: Result<string>) => void = () => undefined;
    let reject: (reason: unknown) => void = () => undefined;
    const promise = new Promise<Result<string>>((r, j) => {
      resolve = r;
      reject = j;
    });
    const entry: Pending = {
      resolve: (value) => {
        open -= 1;
        resolve(value);
      },
      reject: () => {
        open -= 1;
        reject(new Error("torn down"));
      },
      cancelled: false,
    };
    open += 1;
    maxOpen = Math.max(maxOpen, open);
    pending.push(entry);
    return {
      promise,
      cancel: () => {
        entry.cancelled = true;
      },
    };
  });
  return { read, pending, maxOpen: () => maxOpen };
}

let hidden = false;

function setHidden(value: boolean): void {
  hidden = value;
  document.dispatchEvent(new Event("visibilitychange"));
}

beforeEach(() => {
  vi.useFakeTimers();
  hidden = false;
  Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
});

afterEach(() => {
  vi.useRealTimers();
});

async function settle(entry: Pending | undefined, data: string): Promise<void> {
  await act(async () => {
    entry?.resolve({ ok: true, data });
    await Promise.resolve();
  });
}

describe("useOverviewPoll", () => {
  it("reads at once, then 60 seconds after each read settles, never two at a time", async () => {
    const reader = fakeReader();
    const { result } = renderHook(() => useOverviewPoll("movers:merged", reader.read));
    expect(reader.read).toHaveBeenCalledTimes(1);
    expect(result.current.reading).toBe(true);

    // A slow read: a minute passes and no second read starts.
    await act(async () => {
      vi.advanceTimersByTime(OVERVIEW_POLL_MS * 2);
    });
    expect(reader.read).toHaveBeenCalledTimes(1);

    await settle(reader.pending[0], "first");
    expect(result.current.result).toEqual({ ok: true, data: "first" });
    expect(result.current.reading).toBe(false);

    await act(async () => {
      vi.advanceTimersByTime(OVERVIEW_POLL_MS - 1);
    });
    expect(reader.read).toHaveBeenCalledTimes(1);
    await act(async () => {
      vi.advanceTimersByTime(1);
    });
    expect(reader.read).toHaveBeenCalledTimes(2);
    expect(result.current.result).toEqual({ ok: true, data: "first" });
    expect(reader.maxOpen()).toBe(1);
  });

  it("cancels the read in flight and reads nothing more after unmount", async () => {
    const reader = fakeReader();
    const { unmount } = renderHook(() => useOverviewPoll("movers:merged", reader.read));
    unmount();
    expect(reader.pending[0]?.cancelled).toBe(true);
    await settle(reader.pending[0], "late");
    await act(async () => {
      vi.advanceTimersByTime(OVERVIEW_POLL_MS * 5);
    });
    expect(reader.read).toHaveBeenCalledTimes(1);
  });

  it("clears the timer on unmount between reads", async () => {
    const reader = fakeReader();
    const { unmount } = renderHook(() => useOverviewPoll("movers:merged", reader.read));
    await settle(reader.pending[0], "first");
    unmount();
    await act(async () => {
      vi.advanceTimersByTime(OVERVIEW_POLL_MS * 5);
    });
    expect(reader.read).toHaveBeenCalledTimes(1);
  });

  it("starts the new view at once when the view changes, and drops the old view's late answer", async () => {
    const reader = fakeReader();
    const { result, rerender } = renderHook(({ view }) => useOverviewPoll(view, reader.read), {
      initialProps: { view: "movers:merged" },
    });
    rerender({ view: "movers:lighter" });
    expect(reader.pending[0]?.cancelled).toBe(true);
    expect(reader.read).toHaveBeenCalledTimes(2);
    await settle(reader.pending[0], "old view");
    expect(result.current.result).toBeUndefined();
    await settle(reader.pending[1], "new view");
    expect(result.current.result).toEqual({ ok: true, data: "new view" });
  });

  it("starts no read while the window is hidden, and catches up on return", async () => {
    const reader = fakeReader();
    renderHook(() => useOverviewPoll("heatmap:merged", reader.read));
    await settle(reader.pending[0], "first");

    await act(async () => {
      setHidden(true);
      vi.advanceTimersByTime(OVERVIEW_POLL_MS * 3);
    });
    expect(reader.read).toHaveBeenCalledTimes(1);

    await act(async () => {
      setHidden(false);
    });
    expect(reader.read).toHaveBeenCalledTimes(2);
  });

  it("on return waits out the rest of the minute when the last read is fresh", async () => {
    const reader = fakeReader();
    renderHook(() => useOverviewPoll("heatmap:merged", reader.read));
    await settle(reader.pending[0], "first");
    await act(async () => {
      vi.advanceTimersByTime(20_000);
      setHidden(true);
      vi.advanceTimersByTime(10_000);
      setHidden(false);
    });
    expect(reader.read).toHaveBeenCalledTimes(1);
    await act(async () => {
      vi.advanceTimersByTime(29_999);
    });
    expect(reader.read).toHaveBeenCalledTimes(1);
    await act(async () => {
      vi.advanceTimersByTime(1);
    });
    expect(reader.read).toHaveBeenCalledTimes(2);
  });

  it("reads once when there is no interval, and again only on refresh", async () => {
    const reader = fakeReader();
    const { result } = renderHook(() => useOverviewPoll("lookup:PEPE", reader.read, { intervalMs: null }));
    await settle(reader.pending[0], "first");
    await act(async () => {
      vi.advanceTimersByTime(OVERVIEW_POLL_MS * 5);
    });
    expect(reader.read).toHaveBeenCalledTimes(1);
    await act(async () => {
      result.current.refresh();
    });
    expect(reader.read).toHaveBeenCalledTimes(2);
  });

  it("stays idle when disabled", async () => {
    const reader = fakeReader();
    renderHook(() => useOverviewPoll("lookup:", reader.read, { enabled: false }));
    await act(async () => {
      vi.advanceTimersByTime(OVERVIEW_POLL_MS * 2);
    });
    expect(reader.read).not.toHaveBeenCalled();
  });
});

function refused(message: string): Result<string> {
  return {
    ok: false,
    error: {
      code: "internal.unexpected",
      domain: "market",
      message,
      retryable: true,
      userActionable: false,
      redacted: true,
      correlationId: "11111111-1111-4111-8111-111111111111",
    },
  };
}

async function fail(entry: Pending | undefined, message: string): Promise<void> {
  await act(async () => {
    entry?.resolve(refused(message));
    await Promise.resolve();
  });
}

describe("useOverviewPoll - a failed refresh", () => {
  it("keeps the last good answer when a later read is refused, names the failure, and clears it on the next good read", async () => {
    const now = vi.fn(() => 1_000);
    const reader = fakeReader();
    const { result } = renderHook(() => useOverviewPoll("movers:merged", reader.read, { now }));
    await settle(reader.pending[0], "first");
    now.mockReturnValue(61_000);
    await act(async () => {
      vi.advanceTimersByTime(OVERVIEW_POLL_MS);
    });
    await fail(reader.pending[1], "OKX timed out");
    expect(result.current.result).toEqual({ ok: true, data: "first" });
    expect(result.current.settledAt).toBe(1_000);
    expect(result.current.refreshFailed).toEqual({ message: "OKX timed out", at: 61_000 });
    expect(result.current.reading).toBe(false);

    // The poll goes on, and a good read clears the failure.
    await act(async () => {
      vi.advanceTimersByTime(OVERVIEW_POLL_MS);
    });
    await settle(reader.pending[2], "second");
    expect(result.current.result).toEqual({ ok: true, data: "second" });
    expect(result.current.refreshFailed).toBeNull();
  });

  it("keeps the last good answer when a read is cut off, and says so", async () => {
    const reader = fakeReader();
    const { result } = renderHook(() => useOverviewPoll("heatmap:merged", reader.read));
    await settle(reader.pending[0], "first");
    await act(async () => {
      vi.advanceTimersByTime(OVERVIEW_POLL_MS);
    });
    await act(async () => {
      reader.pending[1]?.reject();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(result.current.result).toEqual({ ok: true, data: "first" });
    expect(result.current.refreshFailed?.message).toBe(OVERVIEW_READ_CUT_OFF);
  });

  it("with nothing good yet, holds the refused answer itself", async () => {
    const reader = fakeReader();
    const { result } = renderHook(() => useOverviewPoll("movers:merged", reader.read));
    await fail(reader.pending[0], "Every venue failed");
    expect(result.current.result).toEqual(refused("Every venue failed"));
    expect(result.current.refreshFailed?.message).toBe("Every venue failed");
  });

  it("starts a new view clean, never borrowing the old view's figures or failure", async () => {
    const reader = fakeReader();
    const { result, rerender } = renderHook(({ view }) => useOverviewPoll(view, reader.read), {
      initialProps: { view: "movers:merged" },
    });
    await settle(reader.pending[0], "first");
    await act(async () => {
      vi.advanceTimersByTime(OVERVIEW_POLL_MS);
    });
    await fail(reader.pending[1], "OKX timed out");
    rerender({ view: "movers:okx" });
    expect(result.current.result).toBeUndefined();
    expect(result.current.refreshFailed).toBeNull();
  });

  it("refresh answers when the read it starts has settled", async () => {
    const reader = fakeReader();
    const { result } = renderHook(() => useOverviewPoll("movers:merged", reader.read));
    await fail(reader.pending[0], "boom");
    let done = false;
    await act(async () => {
      void result.current.refresh().then(() => {
        done = true;
      });
      await Promise.resolve();
    });
    expect(reader.read).toHaveBeenCalledTimes(2);
    expect(done).toBe(false);
    await settle(reader.pending[1], "back");
    expect(done).toBe(true);
    expect(result.current.refreshFailed).toBeNull();
  });
});
