/**
 * The overview poll: one read at a time, the next armed only when the last
 * settles, nothing after unmount, and no new read while the window is hidden.
 */

import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Result } from "@shared/ipc/result.js";
import type { AbortableInvocation } from "@shared/types/bridge/common.js";
import { OVERVIEW_POLL_MS, useOverviewPoll } from "../market-overview.js";

interface Pending {
  readonly resolve: (value: Result<string>) => void;
  cancelled: boolean;
}

function fakeReader() {
  const pending: Pending[] = [];
  let open = 0;
  let maxOpen = 0;
  const read = vi.fn((): AbortableInvocation<string> => {
    let resolve: (value: Result<string>) => void = () => undefined;
    const promise = new Promise<Result<string>>((r) => {
      resolve = r;
    });
    const entry: Pending = {
      resolve: (value) => {
        open -= 1;
        resolve(value);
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
