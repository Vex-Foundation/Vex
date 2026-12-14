/**
 * Renderer adapter for the spending limits of Full access
 * (`vex-app/docs/SPEND_LIMITS.md`).
 *
 * These hooks own loading, live sync and invalidation; the Settings Spending
 * section and the header's Pause all cell own rendering and the person's
 * intent. Nothing here decides policy: whether a change needs the password or
 * a touch, and whether the values are acceptable, is decided in main.
 *
 * LIVE. Main broadcasts a fresh view after every change to the limits and
 * after every ledger change that moves the last 24 hours' use, so the query is
 * only the first read and the event keeps it current. An older view never
 * replaces a newer one: a broadcast whose revision is behind the cached one is
 * ignored (the same revision is accepted, since use moves without a write).
 */

import { useEffect } from "react";
import {
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
  type UseMutationResult,
  type UseQueryResult,
} from "@tanstack/react-query";
import type { Result } from "@shared/ipc/result.js";
import type {
  SetSpendPauseInput,
  SpendLimitsView,
  UpdateSpendLimitsInput,
} from "@shared/schemas/spend-limits.js";

type ViewResult = Result<SpendLimitsView>;

export const spendLimitsKey = () => ["settings", "spendLimits"] as const;

/** Write `view` into the cache unless the cache already holds a newer revision. */
function storeView(queryClient: QueryClient, view: SpendLimitsView): void {
  queryClient.setQueryData<ViewResult>(spendLimitsKey(), (current) => {
    if (current?.ok === true && current.data.revision > view.revision) return current;
    return { ok: true, data: view };
  });
}

/** The current limits and use, kept live by main's broadcast. */
export function useSpendLimits(): UseQueryResult<ViewResult> {
  const queryClient = useQueryClient();

  useEffect(() => {
    const off = window.vex.settings.onSpendLimitsChanged((view) => storeView(queryClient, view));
    return () => off();
  }, [queryClient]);

  return useQuery({
    queryKey: spendLimitsKey(),
    queryFn: () => window.vex.settings.getSpendLimits(),
  });
}

/**
 * `retry: false`: a refusal here is an answer for the person (re-auth needed,
 * wrong password, a newer revision), and an automatic second attempt would
 * raise a second Touch ID sheet or count a second wrong password.
 */
export function useUpdateSpendLimits(): UseMutationResult<ViewResult, Error, UpdateSpendLimitsInput> {
  const queryClient = useQueryClient();
  return useMutation({
    retry: false,
    mutationFn: (input) => window.vex.settings.updateSpendLimits(input),
    onSuccess: (result) => {
      if (result.ok) storeView(queryClient, result.data);
    },
    // On every settlement: a revision conflict means the held value is stale.
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: spendLimitsKey() });
    },
  });
}

/** Pause all on or off. Turning it off needs re-auth, as a widening change. */
export function useSetSpendPause(): UseMutationResult<ViewResult, Error, SetSpendPauseInput> {
  const queryClient = useQueryClient();
  return useMutation({
    retry: false,
    mutationFn: (input) => window.vex.settings.setSpendPause(input),
    onSuccess: (result) => {
      if (result.ok) storeView(queryClient, result.data);
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: spendLimitsKey() });
    },
  });
}
