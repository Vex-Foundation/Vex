/**
 * Models TanStack Query hook: the model list a session can pick from (F06).
 *
 * Read-only — `source: "catalog"` (the active backend's tool-capable
 * catalogue, the configured default first and marked `isDefault`),
 * `"global_default"` (the catalogue was unreadable: the single env-derived
 * option) or `"unconfigured"` (empty list). Main reads the keyless
 * catalogue, or a chosen key's own list (per-chat key); the renderer never
 * calls a provider.
 */

import {
  queryOptions,
  useQueries,
  useQuery,
  type UseQueryResult,
} from "@tanstack/react-query";
import type { Result } from "@shared/ipc/result.js";
import type { ModelSource, ModelsListAvailableResult, ModelsSetupListResult } from "@shared/schemas/models.js";
import { modelsKeys } from "./queryKeys.js";

const STALE_MS = 60_000;

/** A source's cache name: `key:{id}` or `vex`. */
function sourceKey(source: ModelSource): string {
  return source.kind === "vex" ? "vex" : `key:${source.keyId}`;
}

function availableOptions(source: ModelSource | null) {
  return queryOptions({
    queryKey: source === null ? modelsKeys.available() : modelsKeys.availableFor(sourceKey(source)),
    queryFn: () => window.vex.models.listAvailable(source === null ? {} : { source }),
    staleTime: STALE_MS,
  });
}

/**
 * The list a chat can pick from: the account's default source's without a
 * `source`, else that source's own (a saved key's, or Vex Inference's; a key
 * that cannot run answers with an error naming why).
 */
export function useAvailableModels(source: ModelSource | null = null): UseQueryResult<
  Result<ModelsListAvailableResult>
> {
  return useQuery(availableOptions(source));
}

/**
 * Several sources' lists at once, each its own query (the picker's runnable
 * sources, read while its panel is open): one slow or failing source never
 * holds the others, and each answer is cached for a minute like the default's.
 */
export function useAvailableModelsFor(
  sources: readonly (ModelSource | null)[],
): readonly UseQueryResult<Result<ModelsListAvailableResult>>[] {
  return useQueries({ queries: sources.map((source) => availableOptions(source)) });
}

/**
 * The picker's NOT SET UP rows (the bundled snapshot's short list per hosted
 * provider). Read once while the panel is open; the snapshot does not change
 * while the app runs.
 */
export function useSetupModels(enabled: boolean): UseQueryResult<Result<ModelsSetupListResult>> {
  return useQuery({
    queryKey: modelsKeys.setup(),
    queryFn: () => window.vex.models.listSetup(),
    staleTime: Number.POSITIVE_INFINITY,
    enabled,
  });
}
