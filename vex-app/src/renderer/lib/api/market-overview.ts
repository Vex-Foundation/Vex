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
 * A READ THAT FAILS KEEPS THE LAST GOOD ANSWER (H3-DESKTOP section 1.9, "A
 * failed refresh", as the Watchlist does): the figures stay and
 * `refreshFailed` names the failure and its time, until a read succeeds. Only
 * a view with nothing good yet shows the failed answer itself. A new view
 * (another venue, Stocks on or off) starts clean.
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
  /**
   * The last good answer, kept on screen while the next read runs and when a
   * later read fails. A failed answer stands here only while nothing good has
   * been read for this view.
   */
  readonly result: Result<T> | undefined;
  /** When `result` arrived (ms since epoch), or null before the first. */
  readonly settledAt: number | null;
  /** True while a read is in flight. */
  readonly reading: boolean;
  /**
   * The newest read failed (refused or cut off): its message and when. Null
   * once a read succeeds again, and on a new view.
   */
  readonly refreshFailed: { readonly message: string; readonly at: number } | null;
}

/** Said when a read is cut off without an answer (a torn-down IPC). */
export const OVERVIEW_READ_CUT_OFF = "The read was cut off before the exchanges answered.";

const IDLE = { result: undefined, settledAt: null, reading: false, refreshFailed: null } as const;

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
): OverviewPollState<T> & { readonly refresh: () => Promise<void> } {
  const intervalMs = options.intervalMs === undefined ? OVERVIEW_POLL_MS : options.intervalMs;
  const enabled = options.enabled ?? true;
  const now = options.now ?? Date.now;

  const [state, setState] = useState<OverviewPollState<T>>(IDLE);
  const readRef = useRef(read);
  readRef.current = read;
  const tickRef = useRef<() => Promise<void>>(() => Promise.resolve());

  useEffect(() => {
    if (!enabled) return undefined;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let inFlight: AbortableInvocation<T> | null = null;
    let inFlightDone: Promise<void> = Promise.resolve();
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
    /**
     * A failed read: the last good answer stays and the failure is named.
     * With nothing good to keep, a refused answer stands as the result.
     */
    const failed = (message: string, refused: Result<T> | null): void => {
      const at = now();
      lastSettled = at;
      setState((s) =>
        s.result?.ok === true || refused === null
          ? { ...s, reading: false, refreshFailed: { message, at } }
          : { result: refused, settledAt: at, reading: false, refreshFailed: { message, at } },
      );
    };
    function tick(): Promise<void> {
      clearTimer();
      if (!alive) return Promise.resolve();
      if (inFlight !== null) return inFlightDone;
      const invocation = readRef.current();
      inFlight = invocation;
      setState((s) => ({ ...s, reading: true }));
      inFlightDone = invocation.promise.then(
        (result) => {
          if (!alive || inFlight !== invocation) return;
          inFlight = null;
          if (result.ok) {
            lastSettled = now();
            setState({ result, settledAt: lastSettled, reading: false, refreshFailed: null });
          } else {
            failed(result.error.message, result);
          }
          if (intervalMs !== null) arm(intervalMs);
        },
        () => {
          // The bridge resolves every outcome as a Result; a rejection is a
          // torn-down IPC. Keep the last answer, say the read failed, and try
          // again next minute.
          if (!alive || inFlight !== invocation) return;
          inFlight = null;
          failed(OVERVIEW_READ_CUT_OFF, null);
          if (intervalMs !== null) arm(intervalMs);
        },
      );
      return inFlightDone;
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

    tickRef.current = () => (alive ? tick() : Promise.resolve());
    document.addEventListener("visibilitychange", onVisibility);
    // A new view starts clean: it never borrows another view's figures.
    setState(IDLE);
    void tick();

    return () => {
      alive = false;
      clearTimer();
      document.removeEventListener("visibilitychange", onVisibility);
      tickRef.current = () => Promise.resolve();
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
