/**
 * Followed wallets: the Watchlist section's query, its mutations, and the
 * app-wide activity notices.
 *
 * Main owns every read and write through `window.vex.followedWallets`; a
 * refusal comes back as a value (`{ ok: false, reason, message }`) inside an
 * ok Result, and an IPC error means the database could not be reached.
 * Following only reads public activity: nothing here signs or sends.
 */

import { useEffect } from "react";
import { useQuery, useQueryClient, type QueryClient, type UseQueryResult } from "@tanstack/react-query";
import type { Result } from "@shared/ipc/result.js";
import type { FollowedWalletsSnapshotDto, WalletActivityEventDto } from "@shared/schemas/followed-wallets.js";
import { walletActivitySentence } from "@shared/alerts-copy.js";
import { notify } from "../notifications/index.js";
import { announceOnWatchlist, onWatchlistPage, openWatchlistPage } from "./alerts.js";
import { followedWalletsKeys } from "./queryKeys.js";

export function useFollowedWallets(): UseQueryResult<Result<FollowedWalletsSnapshotDto>> {
  return useQuery({
    queryKey: followedWalletsKeys.list(),
    queryFn: () => window.vex.followedWallets.list(),
    // A preload or harness without the bridge reads nothing.
    enabled: typeof window.vex?.followedWallets?.list === "function",
    retry: 0,
  });
}

export function invalidateFollowedWallets(queryClient: QueryClient): Promise<void> {
  return queryClient.invalidateQueries({ queryKey: followedWalletsKeys.list() });
}

/**
 * Raise the in-app notice for one followed wallet's new activity. Closing it
 * (by the user or by its "Open watchlist" action) acknowledges it, so it is
 * not shown again on the next launch; a replacement or eviction does not.
 *
 * ON THE WATCHLIST no notice is raised: the section refreshes and shows the
 * activity, it is acknowledged as "Open watchlist" would, and the sentence is
 * said politely. Elsewhere nothing changes.
 */
export function notifyWalletActivity(event: WalletActivityEventDto): void {
  if (onWatchlistPage()) {
    void window.vex.followedWallets.acknowledgeActivity({ activityIds: [event.activityId] });
    announceOnWatchlist(walletActivitySentence(event));
    return;
  }
  const handle = notify({
    dedupKey: `wallet_activity:${event.activityId}`,
    severity: "info",
    scope: { kind: "global" },
    source: "followedWallets.activity",
    title: "Wallet activity",
    message: walletActivitySentence(event),
    actions: [{ id: "open", label: "Open watchlist", rank: "primary", run: openWatchlistPage }],
  });
  handle.onDidClose((reason) => {
    if (reason !== "user" && reason !== "action") return;
    void window.vex.followedWallets.acknowledgeActivity({ activityIds: [event.activityId] });
  });
}

/**
 * Mounted once in the app shell. On mount it shows every notice not yet
 * acknowledged (stored while no window was open, or before this window
 * booted), oldest first; afterwards each pushed notice raises and refreshes
 * the list. A click on the OS notification is routed by `usePriceAlertNotices`.
 */
export function useWalletActivityNotices(): void {
  const queryClient = useQueryClient();
  useEffect(() => {
    // A preload or harness without the bridge renders a working shell with no
    // wallet notices, as the other app-wide push hooks do.
    const bridge = window.vex?.followedWallets;
    if (bridge === undefined || typeof bridge.list !== "function") return;
    let cancelled = false;
    void bridge.list().then((result) => {
      if (cancelled || !result.ok) return;
      for (const activity of [...result.data.unacknowledged].reverse()) {
        notifyWalletActivity({
          type: "engine.followed_wallets.activity",
          activityId: activity.id,
          walletId: activity.walletId,
          chain: activity.chain,
          chainId: activity.chainId,
          address: activity.address,
          label: activity.label,
          latest: activity.latest,
          count: activity.count,
          capped: activity.capped,
          direction: activity.direction,
          detectedAt: activity.detectedAt,
        });
      }
    });
    const off = bridge.onActivity((event) => {
      notifyWalletActivity(event);
      void invalidateFollowedWallets(queryClient);
    });
    return () => {
      cancelled = true;
      off();
    };
  }, [queryClient]);
}
