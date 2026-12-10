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
 * Google Gemini) the same holds against the provider's own model list, read
 * with the key (`native-catalog.ts`): listed, and a window the engine knows.
 *
 * A CHOSEN SOURCE (VEX Cloud's per-chat key). A pick may name one of the
 * user's saved keys, or Vex Inference (`models/chat-source.ts`). The key must
 * be in the list and verified, the model must be on THAT key's list (its
 * own model always; another on OpenRouter's catalogue for an OpenRouter
 * key, on its endpoint's `/models` by the same `isPickableEndpointRow` rule
 * for an OpenAI-compatible key, on the provider's own list for an Anthropic
 * or Gemini key), and Vex Inference needs a sign-in and must list the model.
 * A source that is the default is checked as a pick without one
 * (`chat.submit` drops it first). A kind this check has no list for runs
 * only the key's own model.
 *
 * NO NEW `VexErrorCode` (same rule as `engine-failure-copy.ts`): a refused
 * pick is `validation.invalid_input` with an actionable message; an
 * unreadable catalogue is the retryable `provider.unavailable`.
 */

import type { VexError } from "@shared/ipc/result.js";
import type { ModelSource, SessionModelPick } from "@shared/schemas/models.js";
import type { ProviderListOpenAICompatibleModelsResult } from "@shared/schemas/provider.js";
import { backendOfOwnKey, nativeOfOwnKey } from "@vex-agent/inference/own-keys.js";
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
import { chatSourceState, endpointOfKey, type ChatSourceInputs } from "../../models/chat-source.js";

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
  return preset !== null && (await tableKnows(preset.id, modelId));
}

/** Whether the bundled table knows `modelId`'s window AND that it calls tools on `presetId`. */
async function tableKnows(presetId: string, modelId: string): Promise<boolean> {
  const { lookupModel } = await import("@vex-agent/inference/model-data/lookup.js");
  const known = lookupModel(presetId, modelId);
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
  /** Reads a keyless catalogue (OpenRouter's, Vex Inference's); injected in tests. */
  readonly loadCatalogue?: (source: "openrouter" | "vexcloud", signal: AbortSignal) => Promise<readonly string[]>;
  /** The key list and sign-in a chosen source is read against; injected in tests. */
  readonly sourceInputs?: ChatSourceInputs;
}

async function defaultEndpointCatalogue(
  endpoint: ActiveOpenAICompatibleEndpoint,
  signal: AbortSignal,
): Promise<ProviderListOpenAICompatibleModelsResult> {
  const { loadOpenAICompatibleModelCatalog } = await import("../../onboarding/openai-compatible-model-catalog.js");
  return loadOpenAICompatibleModelCatalog({ ...endpoint, signal });
}

async function defaultNativeCatalogue(
  provider: "anthropic" | "gemini",
  apiKey: string,
  signal: AbortSignal,
): ReturnType<NativeCatalogueLoader> {
  const { loadNativeModelRows } = await import("../../models/native-catalog.js");
  return loadNativeModelRows(provider, apiKey, signal);
}

async function defaultCatalogue(source: "openrouter" | "vexcloud", signal: AbortSignal): Promise<readonly string[]> {
  const { loadProviderModelCatalog } = await import("../../onboarding/provider-model-catalog.js");
  const catalog = await loadProviderModelCatalog({ source, signal });
  return catalog.models.map((row) => row.modelId);
}

/**
 * A pick on an OpenAI-compatible endpoint: its own model runs; any other
 * model only when the table knows it (else the window copy) AND the
 * endpoint lists it, by the same rule the picker's list applies.
 */
async function checkOpenAICompatiblePick(
  pick: SessionModelPick,
  correlationId: string,
  signal: AbortSignal,
  backendName: string,
  deps: CheckModelPickDeps,
  target: {
    readonly ownModel: string | undefined;
    readonly presetId: string | null;
    readonly endpoint: ActiveOpenAICompatibleEndpoint | null;
  },
): Promise<VexError | null> {
  if (pick.modelId === target.ownModel) return null;
  if (target.presetId === null || !(await tableKnows(target.presetId, pick.modelId))) {
    return refusedPick(
      correlationId,
      `Vex does not know the context window of ${pick.modelId} on ${backendName}. Make it the default model in Settings > Models (where you can enter its window), then send.`,
    );
  }
  const endpoint = target.endpoint;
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

/**
 * A pick on a direct provider (the default key's, or a chosen key's): its own
 * model runs; any other model only when the provider's own list names it and
 * the engine knows its window (the picker's rule, `native-catalog.ts`).
 */
async function checkNativePick(
  pick: SessionModelPick,
  correlationId: string,
  signal: AbortSignal,
  backendName: string,
  deps: CheckModelPickDeps,
  target: {
    readonly ownModel: string | undefined;
    readonly provider: "anthropic" | "gemini" | null;
    readonly apiKey: string | null;
  },
): Promise<VexError | null> {
  if (pick.modelId === target.ownModel) return null;
  if (target.provider === null || target.apiKey === null) return catalogueUnavailable(correlationId, backendName);
  try {
    const rows = await (deps.loadNativeCatalogue ?? defaultNativeCatalogue)(target.provider, target.apiKey, signal);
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

/** Whether a keyless catalogue lists the model; an unreadable one is the retryable refusal. */
async function checkCatalogue(
  pick: SessionModelPick,
  source: "openrouter" | "vexcloud",
  correlationId: string,
  signal: AbortSignal,
  backendName: string,
  deps: CheckModelPickDeps,
): Promise<VexError | null> {
  try {
    const listed = await (deps.loadCatalogue ?? defaultCatalogue)(source, signal);
    if (listed.includes(pick.modelId)) return null;
  } catch (cause) {
    if (cause instanceof Error && cause.name === "AbortError") throw cause;
    return catalogueUnavailable(correlationId, backendName);
  }
  return refusedPick(
    correlationId,
    `${backendName} does not offer ${pick.modelId}. Pick another model, then send.`,
  );
}

/**
 * A pick on a chosen source that is not the default: the key exists and is
 * verified (or Vex Inference is signed in), the pick names that source's own
 * backend, and the model is on that source's list.
 */
async function checkSourcePick(
  pick: SessionModelPick,
  source: ModelSource,
  correlationId: string,
  signal: AbortSignal,
  deps: CheckModelPickDeps,
): Promise<VexError | null | "default"> {
  const state = chatSourceState(source, deps.sourceInputs);
  switch (state.kind) {
    case "default":
      return "default";
    case "stale":
      return refusedPick(
        correlationId,
        state.reason === "key_removed"
          ? "The key this chat runs on is no longer in your keys. Pick a model again, then send."
          : state.reason === "key_unverified"
            ? `${state.name ?? "That key"} is not verified. Check it in Settings > Models, or pick another key, then send.`
            : "Vex Inference needs a sign-in. Sign in on its side of Settings > Models, or pick another key, then send.",
      );
    case "vex":
      if (pick.provider !== "vexcloud") return backendMismatch(pick, "Vex Inference", correlationId);
      return checkCatalogue(pick, "vexcloud", correlationId, signal, "Vex Inference", deps);
    case "key": {
      const { key, name } = state;
      const backend = backendOfOwnKey(key.provider);
      if (pick.provider !== backend) return backendMismatch(pick, name.replace(/^Your /, "your "), correlationId);
      if (pick.modelId === key.model) return null;
      switch (backend) {
        case "openrouter":
          return checkCatalogue(pick, "openrouter", correlationId, signal, "OpenRouter", deps);
        case "openai-compatible": {
          const endpoint = endpointOfKey(key);
          return checkOpenAICompatiblePick(pick, correlationId, signal, endpoint?.preset.displayName ?? name, deps, {
            ownModel: key.model,
            presetId: endpoint?.preset.id ?? null,
            endpoint,
          });
        }
        case "anthropic":
        case "gemini":
          return checkNativePick(pick, correlationId, signal, BACKEND_NAME[backend], deps, {
            ownModel: key.model,
            provider: nativeOfOwnKey(key.provider),
            apiKey: key.apiKey,
          });
        default:
          // A kind with no list here runs its own model only.
          return refusedPick(correlationId, `${name} runs ${key.model}. Pick that model, or another key, then send.`);
      }
    }
  }
}

function backendMismatch(pick: SessionModelPick, sourceName: string, correlationId: string): VexError {
  return refusedPick(
    correlationId,
    `${pick.modelId} was picked for ${BACKEND_NAME[pick.provider]}, not ${sourceName}. Pick a model again, then send.`,
  );
}

/** `null` when the pick may run; otherwise the error to return. */
export async function checkModelPick(
  pick: SessionModelPick,
  correlationId: string,
  signal: AbortSignal,
  deps: CheckModelPickDeps = {},
): Promise<VexError | null> {
  if (pick.source !== undefined) {
    const checked = await checkSourcePick(pick, pick.source, correlationId, signal, deps);
    if (checked !== "default") return checked;
  }
  const backend = activeInferenceProviderMode();
  const backendName = activeProviderDisplayName();
  if (pick.provider !== backend) {
    return refusedPick(
      correlationId,
      `${pick.modelId} was picked for ${BACKEND_NAME[pick.provider]}, but Vex now runs on ${backendName}. Pick a model again, then send.`,
    );
  }
  if (backend === "openai-compatible") {
    return checkOpenAICompatiblePick(pick, correlationId, signal, backendName, deps, {
      ownModel: process.env.AGENT_MODEL?.trim(),
      presetId: activeOpenAICompatiblePreset()?.id ?? null,
      endpoint: activeOpenAICompatibleEndpoint(),
    });
  }
  if (backend === "anthropic" || backend === "gemini") {
    return checkNativePick(pick, correlationId, signal, backendName, deps, {
      ownModel: process.env.AGENT_MODEL?.trim(),
      provider: activeNativeProvider(),
      apiKey: activeNativeApiKey(),
    });
  }
  return checkCatalogue(pick, backend, correlationId, signal, backendName, deps);
}
