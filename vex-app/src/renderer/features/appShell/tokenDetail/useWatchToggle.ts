/**
 * The token modal's watchlist key: follow the token through the Watchlist's
 * own write (`alerts.editWatchlist`), or say it is followed and offer
 * Remove in the same place.
 *
 * WHAT IT READS. Whether the token is followed comes from the watchlist the
 * app already holds (TanStack's cache under `alertsKeys.watchlist()`), read
 * with the query disabled: opening the modal on the Overview never starts a
 * watchlist read of its own (that read prices every row over the network).
 * On the Watchlist page the list is live, so the answer is too. A token the
 * cache does not show is offered Add; adding is idempotent in the engine
 * (`created: false` for one already there), so the worst case is an Add that
 * answers "In watchlist".
 */

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { Result } from "@shared/ipc/result.js";
import type { EditWatchlistInput, WatchlistItemDto, WatchlistSnapshotDto } from "@shared/schemas/alerts.js";
import { invalidateWatchlist } from "../../../lib/api/alerts.js";
import { alertsKeys } from "../../../lib/api/queryKeys.js";

/** What the Watchlist can follow for this token, or why it cannot. */
export type WatchTarget =
  | { readonly kind: "lighter"; readonly environment: "core" | "rhc"; readonly market: string }
  | { readonly kind: "dex"; readonly chain: string; readonly address: string; readonly label?: string }
  | { readonly kind: "none"; readonly reason: string };

export interface WatchToggle {
  readonly target: WatchTarget;
  /** The token is on the watchlist, by the cache or by this modal's own write. */
  readonly followed: boolean;
  readonly busy: "add" | "remove" | null;
  /** A refusal or failure, in the engine's own words. */
  readonly error: string | null;
  readonly add: () => void;
  readonly remove: () => void;
}

/** The watchlist row this target is, if the list holds it. */
export function findWatched(
  items: readonly WatchlistItemDto[],
  target: WatchTarget,
): WatchlistItemDto | null {
  if (target.kind === "none") return null;
  if (target.kind === "dex") {
    const address = target.address.toLowerCase();
    return items.find((item) => item.assetKind === "token" && item.chain === target.chain && item.address.toLowerCase() === address) ?? null;
  }
  const market = target.market.toUpperCase();
  return (
    items.find(
      (item) => item.assetKind !== "token" && item.chain === target.environment && item.label.toUpperCase() === market,
    ) ?? null
  );
}

function addInput(target: Exclude<WatchTarget, { kind: "none" }>): EditWatchlistInput {
  return target.kind === "lighter"
    ? { action: "add", venue: "lighter", environment: target.environment, market: target.market }
    : { action: "add", chain: target.chain, tokenAddress: target.address, ...(target.label === undefined ? {} : { label: target.label }) };
}

function refusalOf(result: Result<{ readonly ok: boolean; readonly message?: string }>): string | null {
  if (!result.ok) return result.error.message;
  if (result.data.ok) return null;
  return result.data.message ?? "The watchlist refused this.";
}

interface OwnWrite {
  readonly key: string;
  readonly followed: boolean;
  readonly assetKey: string | null;
}

/** One string per target, so a write is never read against another token. */
export function targetKey(target: WatchTarget): string {
  if (target.kind === "none") return "none";
  return target.kind === "lighter" ? `lighter:${target.environment}:${target.market.toUpperCase()}` : `dex:${target.chain}:${target.address.toLowerCase()}`;
}

export function useWatchToggle(target: WatchTarget): WatchToggle {
  const queryClient = useQueryClient();
  // The cache only: `enabled: false` never fetches.
  const cached = useQuery<Result<WatchlistSnapshotDto>>({
    queryKey: alertsKeys.watchlist(),
    queryFn: () => window.vex.alerts.getWatchlist(),
    enabled: false,
  });
  const items = cached.data?.ok === true ? cached.data.data.items : [];
  const inCache = findWatched(items, target);
  // This modal's own write wins over the cache until the cache catches up;
  // it and a failure's words belong to the token they were made for.
  const key = targetKey(target);
  const [ownState, setOwnState] = useState<OwnWrite | null>(null);
  const [busy, setBusy] = useState<"add" | "remove" | null>(null);
  const [errorState, setErrorState] = useState<{ readonly key: string; readonly words: string } | null>(null);
  const own = ownState?.key === key ? ownState : null;
  const error = errorState?.key === key ? errorState.words : null;
  const followed = own?.followed ?? inCache !== null;
  const assetKey = own === null ? (inCache?.assetKey ?? null) : own.assetKey;
  const setOwn = (write: Omit<OwnWrite, "key">): void => setOwnState({ key, ...write });
  const setError = (words: string | null): void => setErrorState(words === null ? null : { key, words });

  const add = (): void => {
    if (target.kind === "none" || busy !== null) return;
    setBusy("add");
    setError(null);
    void window.vex.alerts
      .editWatchlist(addInput(target))
      .then((result) => {
        const refusal = refusalOf(result);
        if (refusal !== null) {
          setError(refusal);
          return;
        }
        if (result.ok && result.data.ok && result.data.action === "add") {
          setOwn({ followed: true, assetKey: result.data.item.assetKey });
        }
        void invalidateWatchlist(queryClient);
      })
      .catch(() => setError("Couldn't add it to the watchlist. Try again."))
      .finally(() => setBusy(null));
  };

  const remove = (): void => {
    if (assetKey === null || busy !== null) return;
    setBusy("remove");
    setError(null);
    void window.vex.alerts
      .editWatchlist({ action: "remove", assetKey })
      .then((result) => {
        const refusal = refusalOf(result);
        if (refusal !== null) {
          setError(refusal);
          return;
        }
        setOwn({ followed: false, assetKey: null });
        void invalidateWatchlist(queryClient);
      })
      .catch(() => setError("Couldn't remove it from the watchlist. Try again."))
      .finally(() => setBusy(null));
  };

  return { target, followed, busy, error, add, remove };
}
