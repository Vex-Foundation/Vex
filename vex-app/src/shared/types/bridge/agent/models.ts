import type { Result } from "../../../ipc/result.js";
import type {
  ModelsListAvailableInput,
  ModelsListAvailableResult,
  ModelsSetupListResult,
} from "../../../schemas/models.js";
import type {
  OwnKeyIdInput,
  OwnKeysAddInput,
  OwnKeysFallbackInput,
  OwnKeysListModelsInput,
  OwnKeysState,
} from "../../../schemas/own-model-keys.js";
import type { ProviderListOpenAICompatibleModelsResult } from "../../../schemas/provider.js";

/**
 * Global model catalogue. Returns the configured global default from env
 * (single option or empty). A future OpenRouter `/models` fetch could
 * enrich the option metadata (pricing, context length).
 *
 * The `ownKeys*` calls are Settings > Models, the Own key side. Each answers
 * with the whole list as the page shows it (never a key).
 */
export interface ModelsBridge {
  readonly listAvailable: (
    input: ModelsListAvailableInput
  ) => Promise<Result<ModelsListAvailableResult>>;
  /** The picker's NOT SET UP rows, from the bundled snapshot (no network). */
  readonly listSetup: () => Promise<Result<ModelsSetupListResult>>;
  readonly ownKeysList: () => Promise<Result<OwnKeysState>>;
  readonly ownKeysAdd: (input: OwnKeysAddInput) => Promise<Result<OwnKeysState>>;
  readonly ownKeysCheck: (input: OwnKeyIdInput) => Promise<Result<OwnKeysState>>;
  readonly ownKeysMakeDefault: (input: OwnKeyIdInput) => Promise<Result<OwnKeysState>>;
  readonly ownKeysRemove: (input: OwnKeyIdInput) => Promise<Result<OwnKeysState>>;
  readonly ownKeysSetFallback: (input: OwnKeysFallbackInput) => Promise<Result<OwnKeysState>>;
  readonly ownKeysUse: () => Promise<Result<OwnKeysState>>;
  /** A direct provider's models for Add key. The typed key rides this one call. */
  readonly ownKeysListModels: (
    input: OwnKeysListModelsInput
  ) => Promise<Result<ProviderListOpenAICompatibleModelsResult>>;
}
