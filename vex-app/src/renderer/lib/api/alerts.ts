/**
 * Watchlist and price alerts (F01): the page's query, its mutations, and the
 * app-wide fired-alert notices.
 *
 * Main owns every read and write through `window.vex.alerts`; a refusal comes
 * back as a value (`{ ok: false, reason, message }`) inside an ok Result, and
 * an IPC error means the database could not be reached.
 */

import { useEffect } from "react";
import { useQuery, useQueryClient, type QueryClient, type UseQueryResult } from "@tanstack/react-query";
import type { Result } from "@shared/ipc/result.js";
import type { PriceAlertFiredEventDto, SearchTokensResult, WatchlistSnapshotDto } from "@shared/schemas/alerts.js";
import { firedAlertSentence } from "@shared/alerts-copy.js";
import { notify } from "../notifications/index.js";
import { useUiStore } from "../../stores/uiStore.js";
import { useLighterTradingMarkets } from "./lighter-trading.js";
import { alertsKeys } from "./queryKeys.js";

/** While the page is open, prices refresh this often (DexScreener's own cache is ~30 s). */
export const WATCHLIST_REFRESH_MS = 60_000;

export function useWatchlist(): UseQueryResult<Result<WatchlistSnapshotDto>> {
  return useQuery({
    queryKey: alertsKeys.watchlist(),
    queryFn: () => window.vex.alerts.getWatchlist(),
    refetchInterval: WATCHLIST_REFRESH_MS,
    retry: 0,
  });
}

/**
 * The add form's token search. One read per chain and settled query; a
 * superseded query aborts through TanStack's signal, and an answer is kept
 * for 30 s so retyping the same ticker does not ask DexScreener again.
 */
export function useTokenSearch(
  chain: string,
  query: string,
  enabled: boolean,
): UseQueryResult<Result<SearchTokensResult>> {
  return useQuery({
    queryKey: alertsKeys.tokenSearch(chain, query),
    queryFn: () => window.vex.alerts.searchTokens({ chain, query }),
    enabled,
    staleTime: 30_000,
    retry: 0,
  });
}

/** One active Lighter market the add form can follow. */
export interface LighterAlertMarket {
  readonly marketId: number;
  readonly symbol: string;
  readonly kind: "perp" | "spot";
  readonly quoteVolume: number | null;
}

export interface LighterAlertMarkets {
  readonly markets: readonly LighterAlertMarket[];
  readonly loading: boolean;
  /** The read's own words when it failed, else `null`. */
  readonly error: string | null;
}

/**
 * The ACTIVE markets of one Lighter environment, for the Watchlist add form.
 * It is the desk's market list query (`useLighterTradingMarkets`), the same
 * key and cache, so the page adds no second poll of Lighter's catalogue.
 */
export function useLighterAlertMarkets(environment: "core" | "rhc", enabled: boolean): LighterAlertMarkets {
  const query = useLighterTradingMarkets(environment, enabled);
  const data = query.data;
  if (data === undefined) return { markets: [], loading: query.isFetching, error: null };
  if (!data.ok) return { markets: [], loading: false, error: data.error.message };
  return {
    markets: data.data.markets
      .filter((market) => market.status === "active")
      .map((market) => ({
        marketId: market.marketId,
        symbol: market.symbol,
        kind: market.marketType,
        quoteVolume: market.activity24h.quoteVolume,
      })),
    loading: false,
    error: null,
  };
}

export function invalidateWatchlist(queryClient: QueryClient): Promise<void> {
  return queryClient.invalidateQueries({ queryKey: alertsKeys.watchlist() });
}

/** Open the Watchlist page from anywhere. */
export function openWatchlistPage(): void {
  useUiStore.getState().setShellRoute({ kind: "watchlist", origin: null });
}

/**
 * The Watchlist is the page on screen. Read at the moment a notice would be
 * raised: there the page itself shows what fired, so no toast covers it.
 */
export function onWatchlistPage(): boolean {
  return useUiStore.getState().shellRoute.kind === "watchlist";
}

type WatchlistListener = (text: string) => void;

/** The mounted Watchlist announcers, oldest first: the newest speaks. */
const watchlistListeners: WatchlistListener[] = [];

/**
 * Say a sentence politely on the Watchlist page, in place of the toast it
 * would raise elsewhere (a fired alert, a followed wallet's activity). Module
 * state, not store state: an announcement is a moment, never kept.
 */
export function announceOnWatchlist(text: string): void {
  watchlistListeners[watchlistListeners.length - 1]?.(text);
}

/** The page's announcer listens while it is mounted; the disposer removes only it. */
export function listenWatchlistAnnouncements(listener: WatchlistListener): () => void {
  watchlistListeners.push(listener);
  return () => {
    const at = watchlistListeners.lastIndexOf(listener);
    if (at !== -1) watchlistListeners.splice(at, 1);
  };
}

/**
 * Raise the in-app notice for one fired alert. Closing it (by the user or by
 * its "Open watchlist" action) acknowledges the alert, so it is not shown
 * again on the next launch; a replacement or eviction does not.
 *
 * ON THE WATCHLIST no notice is raised: the page refreshes and its Fired row
 * shows the alert, the alert is acknowledged as "Open watchlist" would, and
 * the sentence is said politely. Elsewhere nothing changes.
 */
export function notifyFiredAlert(alert: PriceAlertFiredEventDto): void {
  if (onWatchlistPage()) {
    void window.vex.alerts.acknowledgeFired({ alertIds: [alert.alertId], clear: false });
    announceOnWatchlist(firedAlertSentence(alert));
    return;
  }
  const handle = notify({
    dedupKey: `price_alert:${alert.alertId}`,
    severity: "info",
    scope: { kind: "global" },
    source: "alerts.price",
    title: "Price alert",
    message: firedAlertSentence(alert),
    actions: [{ id: "open", label: "Open watchlist", rank: "primary", run: openWatchlistPage }],
  });
  handle.onDidClose((reason) => {
    if (reason !== "user" && reason !== "action") return;
    void window.vex.alerts.acknowledgeFired({ alertIds: [alert.alertId], clear: false });
  });
}

/**
 * Mounted once in the app shell. On mount it shows every fired alert not yet
 * acknowledged (one that fired with no window open, or before this window
 * booted); afterwards each pushed alert raises its notice and refreshes the
 * page. Main's request to open the Watchlist (an OS notification click)
 * routes here too.
 */
export function usePriceAlertNotices(): void {
  const queryClient = useQueryClient();
  useEffect(() => {
    // A preload or harness without the bridge renders a working shell with no
    // alert notices, as the other app-wide push hooks do.
    const bridge = window.vex?.alerts;
    if (bridge === undefined || typeof bridge.getWatchlist !== "function") return;
    let cancelled = false;
    void bridge.getWatchlist().then((result) => {
      if (cancelled || !result.ok) return;
      for (const fired of result.data.firedAlerts) {
        if (fired.acknowledgedAt !== null || fired.triggeredAt === null || fired.triggeredPrice === null) continue;
        notifyFiredAlert({
          type: "engine.alerts.price_alert_fired",
          alertId: fired.id,
          assetKey: fired.assetKey,
          assetKind: fired.assetKind,
          chain: fired.chain,
          label: fired.label,
          quoteAsset: fired.quoteAsset,
          bundleSize: fired.bundleSize,
          condition: fired.condition,
          value: fired.value,
          direction: fired.direction,
          triggerPrice: fired.triggerPrice,
          triggeredPrice: fired.triggeredPrice,
          triggeredAt: fired.triggeredAt,
          note: fired.note,
        });
      }
    });
    const offFired = bridge.onPriceAlertFired((alert) => {
      notifyFiredAlert(alert);
      void invalidateWatchlist(queryClient);
    });
    const offOpen = bridge.onOpenWatchlist(openWatchlistPage);
    return () => {
      cancelled = true;
      offFired();
      offOpen();
    };
  }, [queryClient]);
}
