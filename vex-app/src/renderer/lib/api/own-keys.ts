/**
 * Settings > Models, the Own key side: the list as main shows it, and the
 * calls that change it.
 *
 * The list is a query (it carries no key, only each key's last four
 * characters). Add key is a plain async function, NOT a mutation, because its
 * input carries the key the user typed: the caller reads it from an
 * uncontrolled field at submit time and clears the field before the await,
 * as the setup step does (`provider.ts`). The other calls carry an id only.
 *
 * Every successful change writes the answer into the cache and resets the
 * model caches, because the default key may now be a different provider.
 */

import { queryOptions, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import type { Result } from "@shared/ipc/result.js";
import type { OwnKeysAddInput, OwnKeysListModelsInput, OwnKeysState } from "@shared/schemas/own-model-keys.js";
import type { ProviderListOpenAICompatibleModelsResult } from "@shared/schemas/provider.js";
import { modelsKeys, onboardingKeys, sessionModelKeys } from "./queryKeys.js";

function ownKeysOptions() {
  return queryOptions({
    queryKey: modelsKeys.ownKeys(),
    queryFn: () => window.vex.models.ownKeysList(),
    staleTime: 30_000,
  });
}

export function useOwnKeys(): UseQueryResult<Result<OwnKeysState>> {
  return useQuery(ownKeysOptions());
}

/** Add key: ONE real call checks it in main before anything is saved. */
export function addOwnKey(input: OwnKeysAddInput): Promise<Result<OwnKeysState>> {
  return window.vex.models.ownKeysAdd(input);
}

/**
 * A direct provider's models for Add key. A plain call for the same reason as
 * `addOwnKey`: the input may carry the key the user typed.
 */
export function listOwnKeyModels(
  input: OwnKeysListModelsInput,
): Promise<Result<ProviderListOpenAICompatibleModelsResult>> {
  return window.vex.models.ownKeysListModels(input);
}

export type OwnKeyAction =
  | { readonly kind: "check"; readonly id: string }
  | { readonly kind: "makeDefault"; readonly id: string }
  | { readonly kind: "remove"; readonly id: string }
  | { readonly kind: "fallback"; readonly on: boolean }
  | { readonly kind: "use" };

export function runOwnKeyAction(action: OwnKeyAction): Promise<Result<OwnKeysState>> {
  switch (action.kind) {
    case "check":
      return window.vex.models.ownKeysCheck({ id: action.id });
    case "makeDefault":
      return window.vex.models.ownKeysMakeDefault({ id: action.id });
    case "remove":
      return window.vex.models.ownKeysRemove({ id: action.id });
    case "fallback":
      return window.vex.models.ownKeysSetFallback({ on: action.on });
    case "use":
      return window.vex.models.ownKeysUse();
  }
}

/** Store a fresh answer and drop every cache the default key steers. */
export function useApplyOwnKeysState(): (state: OwnKeysState) => void {
  const queryClient = useQueryClient();
  return (state) => {
    queryClient.setQueryData(modelsKeys.ownKeys(), { ok: true, data: state } satisfies Result<OwnKeysState>);
    void queryClient.invalidateQueries({ queryKey: onboardingKeys.envState() });
    void queryClient.resetQueries({ queryKey: modelsKeys.available() });
    void queryClient.resetQueries({ queryKey: sessionModelKeys.all });
  };
}
