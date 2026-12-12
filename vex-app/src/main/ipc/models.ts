/**
 * Models IPC handler — the model list a session can pick from (F06).
 *
 * Reads `AGENT_PROVIDER` + `AGENT_MODEL` from `process.env` (populated
 * after vault unlock per the onboarding flow) for the configured default,
 * then the ACTIVE backend's keyless catalogue (`loadProviderModelCatalog`,
 * `source` = the mode the engine talks to): the tool-capable rows with their
 * window and exact prices. The default is marked `isDefault` and listed
 * FIRST, so a reader that still takes `models[0]` gets the default. Its
 * reasoning capability comes from the SAME neutral resolver
 * `sessions.getModel` uses (`reasoning-capability-resolver.ts`) — one
 * resolver, two channels, so both stay in lockstep for the same model id;
 * every other row reads the same catalogue snapshot's capability map.
 *
 * When the catalogue cannot be read the list degrades to today's single
 * default option (`source: "global_default"`). When the env vars are missing
 * the handler returns `{source: "unconfigured", models: [], fetchedAt: null}`
 * — empty list, never an error toast.
 *
 * ONE SOURCE'S LIST (the picker's source switch, VEX Cloud's per-chat key).
 * With `input.source`, the list is that source's own: a saved key's
 * catalogue (OpenRouter's for an OpenRouter key, its endpoint's `/models` by
 * the same pickable rule for an OpenAI-compatible key, the provider's own
 * list for an Anthropic or Gemini key, the key's own model alone for a kind
 * with no list here), the key's own model first and
 * marked `isDefault`; or Vex Inference's, its default the Fallback model,
 * else the default key's model, else the first it lists (the rule
 * Settings > Models uses for Fallback). A key that is gone or not verified,
 * or Vex Inference without a sign-in, is refused by name: the picker shows
 * it but cannot choose it. Reading a list never changes anything.
 *
 * THE PICKER'S NOT SET UP ROWS (`listSetup`): each hosted provider's short
 * list from the bundled models.dev snapshot (`models/setup-models.ts`), for
 * the greyed rows under the runnable ones. No network and no key.
 */

import { CH } from "@shared/ipc/channels.js";
import { err, ok, type Result } from "@shared/ipc/result.js";
import {
  modelsListAvailableInputSchema,
  modelsListAvailableResultSchema,
  modelsSetupListInputSchema,
  modelsSetupListResultSchema,
  type ModelOptionDto,
  type ModelSource,
  type ModelsListAvailableResult,
} from "@shared/schemas/models.js";
import { backendOfOwnKey, ownModelKeysFromEnv, type OwnModelKey } from "@vex-agent/inference/own-keys.js";
import { chatSourceState, endpointOfKey } from "../models/chat-source.js";
import { setupModels } from "../models/setup-models.js";
import type { ProviderModelOption } from "@shared/schemas/provider.js";
import { log } from "../logger/index.js";
import { registerHandler } from "./register-handler.js";
import { resolveReasoningCapability } from "./reasoning-capability-resolver.js";
import {
  activeInferenceProviderMode,
  activeNativeApiKey,
  activeOpenAICompatibleEndpoint,
  type ActiveOpenAICompatibleEndpoint,
} from "../vex-cloud/active-mode.js";
import { usdDecimalFromNumber } from "@shared/usd-per-million.js";

const MODEL_ID_MAX = 200;
const PROVIDER_ID_MAX = 64;

function readEnvDefault(): {
  readonly provider: string | null;
  readonly model: string | null;
} {
  const rawProvider = process.env["AGENT_PROVIDER"];
  const rawModel = process.env["AGENT_MODEL"];
  const provider =
    typeof rawProvider === "string" && rawProvider.trim().length > 0
      ? rawProvider.trim()
      : null;
  const model =
    typeof rawModel === "string" && rawModel.trim().length > 0
      ? rawModel.trim()
      : null;
  if (provider !== null && provider.length > PROVIDER_ID_MAX) return { provider: null, model };
  if (model !== null && model.length > MODEL_ID_MAX) return { provider, model: null };
  return { provider, model };
}

/** One catalogue row as a pickable option on the active backend. */
function catalogOption(
  row: ProviderModelOption,
  backend: string,
  reasoning: ModelOptionDto["reasoning"],
  isDefault: boolean,
): ModelOptionDto {
  return {
    providerId: backend,
    modelId: row.modelId,
    displayName: row.displayName,
    brand: row.providerId,
    contextLength: row.contextLength,
    pricingInputPerMillion: row.pricingInputPerMillion,
    pricingOutputPerMillion: row.pricingOutputPerMillion,
    reasoning,
    isDefault,
  };
}

/** Today's single env-derived option: the fallback when no catalogue is readable. */
function envOption(
  provider: string,
  model: string,
  reasoning: ModelOptionDto["reasoning"],
): ModelOptionDto {
  return {
    providerId: provider,
    modelId: model,
    displayName: model,
    brand: provider,
    contextLength: null,
    pricingInputPerMillion: null,
    pricingOutputPerMillion: null,
    reasoning,
    isDefault: true,
  };
}

/**
 * The user's own (OpenAI-compatible) provider: the configured model first,
 * with the window the table knows or the one the user gave at setup, then the
 * endpoint's other models that the bundled table knows BOTH the window and
 * tool support of (the same rule `chat.submit` applies to a pick), so no
 * session can run on a guessed window. An unreadable endpoint degrades to the
 * configured model alone.
 */
async function buildOpenAICompatibleResult(
  model: string,
  defaultReasoning: ModelOptionDto["reasoning"],
  signal: AbortSignal,
  target: {
    readonly endpoint: ActiveOpenAICompatibleEndpoint | null;
    /** The window the user gave for `model` when the table does not know it. */
    readonly userWindow: number | null;
  } = { endpoint: activeOpenAICompatibleEndpoint(), userWindow: envUserWindow() },
): Promise<ModelsListAvailableResult> {
  const endpoint = target.endpoint;
  const { lookupModel } = await import("@vex-agent/inference/model-data/lookup.js");
  const known = endpoint === null ? null : lookupModel(endpoint.preset.id, model);
  const first: ModelOptionDto = {
    ...envOption("openai-compatible", model, defaultReasoning),
    brand: endpoint?.preset.id ?? "openai-compatible",
    contextLength: known?.contextWindow ?? target.userWindow,
    pricingInputPerMillion: known?.price ? usdDecimalFromNumber(known.price.inputPerM) : null,
    pricingOutputPerMillion: known?.price ? usdDecimalFromNumber(known.price.outputPerM) : null,
  };
  if (endpoint === null) return { source: "global_default", models: [first], fetchedAt: null };
  try {
    const { isPickableEndpointRow, loadOpenAICompatibleModelCatalog } = await import(
      "../onboarding/openai-compatible-model-catalog.js"
    );
    const catalog = await loadOpenAICompatibleModelCatalog({ ...endpoint, signal });
    const others: ModelOptionDto[] = catalog.models
      .filter((row) => row.modelId !== model && isPickableEndpointRow(row))
      .map((row) => ({
        providerId: "openai-compatible",
        modelId: row.modelId,
        displayName: row.modelId,
        brand: endpoint.preset.id,
        contextLength: row.contextLength,
        pricingInputPerMillion: row.pricingInputPerMillion,
        pricingOutputPerMillion: row.pricingOutputPerMillion,
        reasoning: null,
        isDefault: false,
      }));
    return { source: "catalog", models: [first, ...others], fetchedAt: new Date().toISOString() };
  } catch (cause) {
    if (cause instanceof Error && cause.name === "AbortError") throw cause;
    // The error is the transport's lean, scrubbed one; still logged by name only.
    log.warn(
      `[ipc:vex:models:listAvailable] ${endpoint.preset.id} model list unavailable; default only ` +
        `class=${cause instanceof Error ? cause.name : typeof cause}`,
    );
    return { source: "global_default", models: [first], fetchedAt: null };
  }
}

/**
 * A direct provider (Anthropic, Google Gemini) on a key: `model` first, then
 * the provider's other models from its own list that the engine knows the
 * window of (`native-catalog.ts`, the rule `chat.submit` applies to a pick),
 * each with the table's price and its own reasoning levels. An unreadable
 * list degrades to `model` alone. The default key by default; a chat's
 * chosen key passes its own key and saved window.
 */
async function buildNativeResult(
  backend: "anthropic" | "gemini",
  model: string,
  defaultReasoning: ModelOptionDto["reasoning"],
  signal: AbortSignal,
  target: { readonly apiKey: string | null; readonly userWindow: number | null } = {
    apiKey: activeNativeApiKey(),
    userWindow: envUserWindow(),
  },
): Promise<ModelsListAvailableResult> {
  const { lookupModel } = await import("@vex-agent/inference/model-data/lookup.js");
  const known = lookupModel(backend, model);
  const fallbackFirst: ModelOptionDto = {
    ...envOption(backend, model, defaultReasoning),
    contextLength: known?.contextWindow ?? target.userWindow,
    pricingInputPerMillion: known?.price ? usdDecimalFromNumber(known.price.inputPerM) : null,
    pricingOutputPerMillion: known?.price ? usdDecimalFromNumber(known.price.outputPerM) : null,
  };
  if (target.apiKey === null) return { source: "global_default", models: [fallbackFirst], fetchedAt: null };
  try {
    const { loadNativeModelRows } = await import("../models/native-catalog.js");
    const rows = await loadNativeModelRows(backend, target.apiKey, signal);
    const option = (row: (typeof rows)[number], isDefault: boolean): ModelOptionDto => ({
      providerId: backend,
      modelId: row.option.modelId,
      displayName: row.displayName,
      brand: backend,
      contextLength: row.option.contextLength,
      pricingInputPerMillion: row.option.pricingInputPerMillion,
      pricingOutputPerMillion: row.option.pricingOutputPerMillion,
      reasoning: row.reasoning,
      isDefault,
    });
    const defaultRow = rows.find((row) => row.option.modelId === model);
    const first =
      defaultRow === undefined
        ? fallbackFirst
        : { ...option(defaultRow, true), contextLength: fallbackFirst.contextLength ?? defaultRow.option.contextLength };
    const others = rows.filter((row) => row.option.modelId !== model && row.pickable).map((row) => option(row, false));
    return { source: "catalog", models: [first, ...others], fetchedAt: new Date().toISOString() };
  } catch (cause) {
    if (cause instanceof Error && cause.name === "AbortError") throw cause;
    // The adapter's lean, scrubbed error; still logged by name only.
    log.warn(
      `[ipc:vex:models:listAvailable] ${backend} model list unavailable; default only ` +
        `class=${cause instanceof Error ? cause.name : typeof cause}`,
    );
    return { source: "global_default", models: [fallbackFirst], fetchedAt: null };
  }
}

/** The window the setup step saved for the default model, when it gave one. */
function envUserWindow(): number | null {
  const userWindow = Number.parseInt(process.env.AGENT_MODEL_CONTEXT_WINDOW ?? "", 10);
  return Number.isInteger(userWindow) && userWindow > 0 ? userWindow : null;
}

async function buildResult(signal: AbortSignal): Promise<ModelsListAvailableResult> {
  const { provider, model } = readEnvDefault();
  if (provider === null || model === null) {
    return { source: "unconfigured", models: [], fetchedAt: null };
  }
  const { reasoning: defaultReasoning } = await resolveReasoningCapability(model, signal);
  const backend = activeInferenceProviderMode();
  if (backend === "openai-compatible") return buildOpenAICompatibleResult(model, defaultReasoning, signal);
  if (backend === "anthropic" || backend === "gemini") {
    return buildNativeResult(backend, model, defaultReasoning, signal);
  }
  return buildCatalogResult(backend, provider, model, defaultReasoning, signal);
}

/**
 * A keyless catalogue (OpenRouter's or Vex Inference's) with `model` first
 * as the default. `defaultReasoning` `undefined` reads the default's level
 * from the same catalogue as every other row.
 */
async function buildCatalogResult(
  backend: "openrouter" | "vexcloud",
  provider: string,
  model: string,
  defaultReasoning: ModelOptionDto["reasoning"] | undefined,
  signal: AbortSignal,
): Promise<ModelsListAvailableResult> {
  let rows: readonly ProviderModelOption[];
  let capabilityOf: (modelId: string) => Promise<ModelOptionDto["reasoning"]>;
  try {
    const { loadProviderModelCatalog, getModelReasoningCapability } = await import(
      "../onboarding/provider-model-catalog.js"
    );
    rows = (await loadProviderModelCatalog({ source: backend, signal })).models;
    // The same snapshot the list came from: a cached map read per row.
    capabilityOf = async (modelId) =>
      (await getModelReasoningCapability(modelId, { source: backend, signal }))?.reasoning ?? null;
  } catch (cause) {
    if (cause instanceof Error && cause.name === "AbortError") throw cause;
    log.warn("[ipc:vex:models:listAvailable] catalogue unavailable; default only", cause);
    return {
      source: "global_default",
      models: [envOption(provider, model, defaultReasoning ?? null)],
      fetchedAt: null,
    };
  }

  const defaultRow = rows.find((row) => row.modelId === model);
  const firstReasoning = defaultReasoning === undefined ? await capabilityOf(model) : defaultReasoning;
  const others: ModelOptionDto[] = [];
  for (const row of rows) {
    if (row.modelId === model) continue;
    others.push(catalogOption(row, backend, await capabilityOf(row.modelId), false));
  }
  // The default first, from its catalogue row when listed; a default the
  // catalogue no longer lists still shows (the engine names it when it fails).
  const first =
    defaultRow === undefined
      ? envOption(backend, model, firstReasoning)
      : catalogOption(defaultRow, backend, firstReasoning, true);
  return {
    source: "catalog",
    models: [first, ...others],
    fetchedAt: new Date().toISOString(),
  };
}

function sourceRefused(correlationId: string, message: string) {
  return err({
    code: "validation.invalid_input" as const,
    domain: "models" as const,
    message,
    retryable: false,
    userActionable: true,
    redacted: true as const,
    correlationId,
  });
}

/** A saved key's own list, its own model first. */
async function buildKeyResult(key: OwnModelKey, signal: AbortSignal): Promise<ModelsListAvailableResult> {
  const backend = backendOfOwnKey(key.provider);
  switch (backend) {
    case "openrouter":
      return buildCatalogResult("openrouter", "openrouter", key.model, undefined, signal);
    case "openai-compatible":
      return buildOpenAICompatibleResult(key.model, null, signal, {
        endpoint: endpointOfKey(key),
        userWindow: key.contextWindow,
      });
    case "anthropic":
    case "gemini":
      return buildNativeResult(backend, key.model, null, signal, {
        apiKey: key.apiKey,
        userWindow: key.contextWindow,
      });
    default:
      // A kind with no list here: its own model alone.
      return { source: "global_default", models: [envOption(backend, key.model, null)], fetchedAt: null };
  }
}

/**
 * Vex Inference's list for a chat that chose it: its default the Fallback
 * model, else the default key's model, else the first it lists.
 */
async function buildVexResult(signal: AbortSignal): Promise<ModelsListAvailableResult> {
  const list = ownModelKeysFromEnv();
  const preferred = [list.fallbackModel, list.keys.find((key) => key.id === list.defaultId)?.model ?? null];
  let listed: readonly string[] = [];
  try {
    const { loadProviderModelCatalog } = await import("../onboarding/provider-model-catalog.js");
    listed = (await loadProviderModelCatalog({ source: "vexcloud", signal })).models.map((row) => row.modelId);
  } catch (cause) {
    if (cause instanceof Error && cause.name === "AbortError") throw cause;
  }
  const model = preferred.find((id) => id !== null && listed.includes(id)) ?? listed[0];
  if (model === undefined) return { source: "unconfigured", models: [], fetchedAt: null };
  return buildCatalogResult("vexcloud", "vexcloud", model, undefined, signal);
}

async function buildSourceResult(
  source: ModelSource,
  signal: AbortSignal,
  correlationId: string,
): Promise<Result<ModelsListAvailableResult>> {
  const state = chatSourceState(source);
  switch (state.kind) {
    case "default":
      return ok(await buildResult(signal));
    case "stale":
      return sourceRefused(
        correlationId,
        state.reason === "key_removed"
          ? "That key is no longer in your list."
          : state.reason === "key_unverified"
            ? `${state.name ?? "That key"} is not verified. Check it in Settings > Models first.`
            : "Sign in to Vex Inference in Settings > Models first.",
      );
    case "vex":
      return ok(await buildVexResult(signal));
    case "key":
      return ok(await buildKeyResult(state.key, signal));
  }
}

export function registerModelsHandlers(): ReadonlyArray<() => void> {
  return [
    registerHandler({
      channel: CH.models.listAvailable,
      domain: "models",
      inputSchema: modelsListAvailableInputSchema,
      outputSchema: modelsListAvailableResultSchema,
      handle: async (
        input,
        ctx,
      ): Promise<Result<ModelsListAvailableResult>> => {
        const outcome =
          input.source === undefined
            ? ok(await buildResult(ctx.signal))
            : await buildSourceResult(input.source, ctx.signal, ctx.requestId);
        if (!outcome.ok) {
          log.info(
            `[ipc:vex:models:listAvailable] source refused kind=${input.source?.kind ?? "none"} ` +
              `correlationId=${ctx.requestId}`,
          );
          return outcome;
        }
        log.info(
          `[ipc:vex:models:listAvailable] ok source=${outcome.data.source} ` +
            `chosen=${input.source?.kind ?? "none"} count=${outcome.data.models.length} ` +
            `correlationId=${ctx.requestId}`,
        );
        return outcome;
      },
    }),
    // The picker's NOT SET UP rows: the bundled snapshot, no network, no key.
    registerHandler({
      channel: CH.models.listSetup,
      domain: "models",
      inputSchema: modelsSetupListInputSchema,
      outputSchema: modelsSetupListResultSchema,
      handle: async () => ok(setupModels()),
    }),
  ];
}
