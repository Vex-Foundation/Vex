/**
 * The Market overview page's reads, polled every 60 seconds while a view is
 * on screen.
 *
 * THE NEXT READ IS ARMED WHEN THE LAST ONE SETTLES, never on a fixed
 * interval: the rule the Board's scheduler holds
 * (`main/market/board-live-scheduler.ts`). A slow venue then makes a slower
 * poll, never two reads of one view at once.
 *
 * The poll lives only as long as the component that asked for it. Unmounting
 * or switching view cancels the read in flight (main stops it once no view
 * waits on it) and clears the timer, so a closed page sends nothing. While
 * the window is hidden no new read starts; on return a view whose last read
 * is a minute old or more reads at once, and a fresher one waits out the
 * rest of its minute.
 *
 * Main owns every venue request and the 60 second cache shared with the
 * agent's `market.*` tools; the renderer only names the view.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import type { Result } from "@shared/ipc/result.js";
import type {
  MarketHeatmapInput,
  MarketHeatmapOutput,
  MarketLookupOutput,
  MarketMoversInput,
  MarketMoversOutput,
} from "@shared/schemas/market-overview.js";
import type { AbortableInvocation } from "@shared/types/bridge/common.js";

export const OVERVIEW_POLL_MS = 60_000;

export interface OverviewPollState<T> {
  /** The last answer, kept on screen while the next read runs. */
  readonly result: Result<T> | undefined;
  /** When the last answer arrived (ms since epoch), or null before the first. */
  readonly settledAt: number | null;
  /** True while a read is in flight. */
  readonly reading: boolean;
}

export interface OverviewPollOptions {
  /** Repeat every this many ms after a read settles; null reads once. */
  readonly intervalMs?: number | null;
  /** False keeps the hook idle: no read, no timer. */
  readonly enabled?: boolean;
  readonly now?: () => number;
}

/**
 * One view's poll. `viewKey` names the view: a new key cuts the old view's
 * read and timer and starts the new view at once.
 */
export function useOverviewPoll<T>(
  viewKey: string,
  read: () => AbortableInvocation<T>,
  options: OverviewPollOptions = {},
): OverviewPollState<T> & { readonly refresh: () => void } {
  const intervalMs = options.intervalMs === undefined ? OVERVIEW_POLL_MS : options.intervalMs;
  const enabled = options.enabled ?? true;
  const now = options.now ?? Date.now;

  const [state, setState] = useState<OverviewPollState<T>>({ result: undefined, settledAt: null, reading: false });
  const readRef = useRef(read);
  readRef.current = read;
  const tickRef = useRef<() => void>(() => undefined);

  useEffect(() => {
    if (!enabled) return undefined;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let inFlight: AbortableInvocation<T> | null = null;
    let lastSettled: number | null = null;

    const clearTimer = (): void => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
    };
    const arm = (delayMs: number): void => {
      clearTimer();
      if (intervalMs === null || document.hidden) return;
      timer = setTimeout(tick, delayMs);
    };
    function tick(): void {
      clearTimer();
      if (!alive || inFlight !== null) return;
      const invocation = readRef.current();
      inFlight = invocation;
      setState((s) => ({ ...s, reading: true }));
      void invocation.promise.then(
        (result) => {
          if (!alive || inFlight !== invocation) return;
          inFlight = null;
          lastSettled = now();
          setState({ result, settledAt: lastSettled, reading: false });
          if (intervalMs !== null) arm(intervalMs);
        },
        () => {
          // The bridge resolves every outcome as a Result; a rejection is a
          // torn-down IPC. Keep the last answer and try again next minute.
          if (!alive || inFlight !== invocation) return;
          inFlight = null;
          setState((s) => ({ ...s, reading: false }));
          if (intervalMs !== null) arm(intervalMs);
        },
      );
    }
    const onVisibility = (): void => {
      if (document.hidden) {
        clearTimer();
        return;
      }
      if (inFlight !== null || intervalMs === null) return;
      const age = lastSettled === null ? Number.POSITIVE_INFINITY : now() - lastSettled;
      if (age >= intervalMs) tick();
      else arm(intervalMs - age);
    };

    tickRef.current = () => {
      if (alive && inFlight === null) tick();
    };
    document.addEventListener("visibilitychange", onVisibility);
    setState({ result: undefined, settledAt: null, reading: false });
    tick();

    return () => {
      alive = false;
      clearTimer();
      document.removeEventListener("visibilitychange", onVisibility);
      tickRef.current = () => undefined;
      inFlight?.cancel();
      inFlight = null;
    };
  }, [viewKey, enabled, intervalMs, now]);

  const refresh = useCallback(() => tickRef.current(), []);
  return { ...state, refresh };
}

export function useOverviewMovers(input: MarketMoversInput, enabled = true) {
  return useOverviewPoll<MarketMoversOutput>(
    `movers:${JSON.stringify(input)}`,
    () => window.vex.market.readOverviewMovers(input),
    { enabled },
  );
}

export function useOverviewHeatmap(input: MarketHeatmapInput, enabled = true) {
  return useOverviewPoll<MarketHeatmapOutput>(
    `heatmap:${JSON.stringify(input)}`,
    () => window.vex.market.readOverviewHeatmap(input),
    { enabled },
  );
}

/** One coin's markets: read once per query, and again only on refresh. */
export function useOverviewLookup(query: string | null) {
  const trimmed = query?.trim() ?? "";
  return useOverviewPoll<MarketLookupOutput>(
    `lookup:${trimmed}`,
    () => window.vex.market.lookupOverview({ query: trimmed }),
    { enabled: trimmed.length > 0, intervalMs: null },
  );
}
