/**
 * `chat.submit` model pick check (F06): a pick reaches the engine only when
 * it names the backend the engine talks to NOW and a model that backend's
 * catalogue lists (tool-capable rows only, the list the picker offers).
 *
 * Main is the authority, the renderer's menu only a convenience: a stale
 * menu after a backend switch, or a hand-built IPC call, is refused here
 * with copy that names the model, before the engine writes anything.
 *
 * On the user's own (OpenAI-compatible) provider the default model always
 * runs; any other pick must be one the picker could offer: the table knows
 * its window and tools AND the endpoint's own model list names it, so no id
 * reaches an endpoint that does not list it. On a direct provider (Anthropic,
 * Google Gemini) the same holds against the provider's own model list.
 *
 * NO NEW `VexErrorCode` (same rule as `engine-failure-copy.ts`): a refused
 * pick is `validation.invalid_input` with an actionable message; an
 * unreadable catalogue is the retryable `provider.unavailable`.
 */

import type { VexError } from "@shared/ipc/result.js";
import type { SessionModelPick } from "@shared/schemas/models.js";
import type { ProviderListOpenAICompatibleModelsResult } from "@shared/schemas/provider.js";
import { log } from "../../logger/index.js";
import {
  activeInferenceProviderMode,
  activeNativeApiKey,
  activeNativeProvider,
  activeOpenAICompatibleEndpoint,
  activeOpenAICompatiblePreset,
  activeProviderDisplayName,
  type ActiveOpenAICompatibleEndpoint,
} from "../../vex-cloud/active-mode.js";

const BACKEND_NAME: Readonly<Record<SessionModelPick["provider"], string>> = {
  openrouter: "OpenRouter",
  vexcloud: "Vex Inference",
  "openai-compatible": "your own provider",
  anthropic: "Anthropic",
  gemini: "Google Gemini",
};

/**
 * Whether a session may run `modelId` on the user's own provider: the
 * configured model always (its window was given at setup when the table does
 * not know it), any other model only when the bundled table knows its window
 * AND that it calls tools, so no session ever runs on a guessed window.
 * Answered without a network call.
 */
export async function isRunnableOpenAICompatibleModel(modelId: string): Promise<boolean> {
  if (modelId === process.env.AGENT_MODEL?.trim()) return true;
  const preset = activeOpenAICompatiblePreset();
  if (preset === null) return false;
  const { lookupModel } = await import("@vex-agent/inference/model-data/lookup.js");
  const known = lookupModel(preset.id, modelId);
  return known !== null && known.contextWindow !== null && known.supportsTools === true;
}

function refusedPick(correlationId: string, message: string): VexError {
  return {
    code: "validation.invalid_input",
    domain: "chat",
    message,
    retryable: false,
    userActionable: true,
    redacted: true,
    correlationId,
  };
}

function catalogueUnavailable(correlationId: string, backendName: string): VexError {
  log.warn(`[ipc:vex:chat:submit] model catalogue unavailable correlationId=${correlationId}`);
  return {
    code: "provider.unavailable",
    domain: "chat",
    message: `Couldn't check the ${backendName} model list. Try again shortly.`,
    retryable: true,
    userActionable: true,
    redacted: true,
    correlationId,
  };
}

/** Reads the endpoint's model list; injected in tests, so no test reaches a real endpoint. */
export type EndpointCatalogueLoader = (
  endpoint: ActiveOpenAICompatibleEndpoint,
  signal: AbortSignal,
) => Promise<ProviderListOpenAICompatibleModelsResult>;

/** Reads a direct provider's model list; injected in tests, so no test reaches a provider. */
export type NativeCatalogueLoader = (
  provider: "anthropic" | "gemini",
  apiKey: string,
  signal: AbortSignal,
) => Promise<readonly { readonly option: { readonly modelId: string }; readonly pickable: boolean }[]>;

export interface CheckModelPickDeps {
  readonly loadEndpointCatalogue?: EndpointCatalogueLoader;
  readonly loadNativeCatalogue?: NativeCatalogueLoader;
}

async function defaultNativeCatalogue(
  provider: "anthropic" | "gemini",
  apiKey: string,
  signal: AbortSignal,
): ReturnType<NativeCatalogueLoader> {
  const { loadNativeModelRows } = await import("../../models/native-catalog.js");
  return loadNativeModelRows(provider, apiKey, signal);
}

/**
 * A pick on a direct provider: the default model runs; any other model only
 * when the provider's own list names it and the engine knows its window (the
 * picker's rule, `native-catalog.ts`).
 */
async function checkNativePick(
  pick: SessionModelPick,
  correlationId: string,
  signal: AbortSignal,
  backendName: string,
  deps: CheckModelPickDeps,
): Promise<VexError | null> {
  if (pick.modelId === process.env.AGENT_MODEL?.trim()) return null;
  const provider = activeNativeProvider();
  const apiKey = activeNativeApiKey();
  if (provider === null || apiKey === null) return catalogueUnavailable(correlationId, backendName);
  try {
    const rows = await (deps.loadNativeCatalogue ?? defaultNativeCatalogue)(provider, apiKey, signal);
    const row = rows.find((entry) => entry.option.modelId === pick.modelId);
    if (row?.pickable === true) return null;
    if (row !== undefined) {
      return refusedPick(
        correlationId,
        `Vex does not know the context window of ${pick.modelId} on ${backendName}. Make it the default model in Settings > Models, then send.`,
      );
    }
  } catch (cause) {
    if (cause instanceof Error && cause.name === "AbortError") throw cause;
    return catalogueUnavailable(correlationId, backendName);
  }
  return refusedPick(
    correlationId,
    `${backendName} does not offer ${pick.modelId}. Pick another model, then send.`,
  );
}

async function defaultEndpointCatalogue(
  endpoint: ActiveOpenAICompatibleEndpoint,
  signal: AbortSignal,
): Promise<ProviderListOpenAICompatibleModelsResult> {
  const { loadOpenAICompatibleModelCatalog } = await import("../../onboarding/openai-compatible-model-catalog.js");
  return loadOpenAICompatibleModelCatalog({ ...endpoint, signal });
}

/**
 * A pick on the user's own provider: the default model runs; any other model
 * only when the table knows it (else the window copy) AND the endpoint lists
 * it, by the same rule the picker's list applies.
 */
async function checkOpenAICompatiblePick(
  pick: SessionModelPick,
  correlationId: string,
  signal: AbortSignal,
  backendName: string,
  deps: CheckModelPickDeps,
): Promise<VexError | null> {
  if (pick.modelId === process.env.AGENT_MODEL?.trim()) return null;
  if (!(await isRunnableOpenAICompatibleModel(pick.modelId))) {
    return refusedPick(
      correlationId,
      `Vex does not know the context window of ${pick.modelId} on ${backendName}. Make it the default model in Settings > Models (where you can enter its window), then send.`,
    );
  }
  const endpoint = activeOpenAICompatibleEndpoint();
  if (endpoint === null) return catalogueUnavailable(correlationId, backendName);
  try {
    const { isPickableEndpointRow } = await import("../../onboarding/openai-compatible-model-catalog.js");
    const catalog = await (deps.loadEndpointCatalogue ?? defaultEndpointCatalogue)(endpoint, signal);
    if (catalog.models.some((row) => row.modelId === pick.modelId && isPickableEndpointRow(row))) return null;
  } catch (cause) {
    if (cause instanceof Error && cause.name === "AbortError") throw cause;
    return catalogueUnavailable(correlationId, backendName);
  }
  return refusedPick(
    correlationId,
    `${backendName} does not offer ${pick.modelId}. Pick another model, then send.`,
  );
}

/** `null` when the pick may run; otherwise the error to return. */
export async function checkModelPick(
  pick: SessionModelPick,
  correlationId: string,
  signal: AbortSignal,
  deps: CheckModelPickDeps = {},
): Promise<VexError | null> {
  const backend = activeInferenceProviderMode();
  const backendName = activeProviderDisplayName();
  if (pick.provider !== backend) {
    return refusedPick(
      correlationId,
      `${pick.modelId} was picked for ${BACKEND_NAME[pick.provider]}, but Vex now runs on ${backendName}. Pick a model again, then send.`,
    );
  }
  if (backend === "openai-compatible") {
    return checkOpenAICompatiblePick(pick, correlationId, signal, backendName, deps);
  }
  if (backend === "anthropic" || backend === "gemini") {
    return checkNativePick(pick, correlationId, signal, backendName, deps);
  }
  try {
    const { loadProviderModelCatalog } = await import("../../onboarding/provider-model-catalog.js");
    const catalog = await loadProviderModelCatalog({ source: backend, signal });
    if (catalog.models.some((row) => row.modelId === pick.modelId)) return null;
  } catch (cause) {
    if (cause instanceof Error && cause.name === "AbortError") throw cause;
    return catalogueUnavailable(correlationId, backendName);
  }
  return refusedPick(
    correlationId,
    `${backendName} does not offer ${pick.modelId}. Pick another model, then send.`,
  );
}
