/**
 * The model list of a direct provider (Anthropic, Google Gemini), read from
 * the provider's own list endpoint with the user's key, and joined with the
 * bundled, dated models.dev table for price (and window, where the table
 * knows it).
 *
 *   - Window: the table's, else the one the provider's list reports.
 *   - Price: the table's only. A model the table does not price has none,
 *     and its cost is shown as unknown, never as $0.
 *   - Tools: every Claude and Gemini chat model takes client tools; a model
 *     the table says cannot is dropped.
 *   - Reasoning: the levels the engine's adapter would offer for the model.
 *
 * The engine's adapters do the request (sent once, the key only in its
 * header, a redirect refused, errors lean and scrubbed). Ids are bounded and
 * de-duplicated; the list is capped.
 */

import type { NativeProviderType } from "@vex-agent/inference/config.js";
import type { ReasoningEffort as EngineReasoningEffort } from "@vex-agent/inference/types.js";
import { lookupModel, priceTableDate } from "@vex-agent/inference/model-data/lookup.js";
import {
  PROVIDER_MODEL_CATALOG_MAX,
  type OpenAICompatibleModelOption,
  type ProviderListOpenAICompatibleModelsResult,
} from "@shared/schemas/provider.js";
import { normalizeReasoningCapability, type ReasoningCapability } from "@shared/schemas/reasoning.js";
import { usdDecimalFromNumber } from "@shared/usd-per-million.js";

const MODEL_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/;

/** One listed model, with what the picker needs beyond the Add key row. */
export interface NativeModelRow {
  readonly option: OpenAICompatibleModelOption;
  readonly displayName: string;
  readonly reasoning: ReasoningCapability | null;
  /**
   * Whether the engine knows this model's window without the default's own
   * setting: the table's for both, or (Anthropic) the Models API's. A
   * non-default pick is offered only then, the same rule the engine's
   * session pick check applies.
   */
  readonly pickable: boolean;
}

/** Where a native row comes from: the engine adapter's list row, reduced. */
export interface NativeListedModel {
  readonly id: string;
  readonly displayName: string;
  readonly contextWindow: number | null;
  readonly maxOutputTokens: number | null;
  readonly efforts: readonly EngineReasoningEffort[];
}

export interface NativeCatalogDeps {
  /** Injected for tests; production reads the provider's own list. */
  readonly list?: (
    provider: NativeProviderType,
    apiKey: string,
    signal: AbortSignal | undefined,
  ) => Promise<readonly NativeListedModel[]>;
}

const DESCENDING_EFFORTS: readonly string[] = ["max", "xhigh", "high", "medium", "low", "minimal"];

/** The adapter's per-model levels as the picker's capability: `mandatory` when there is no Off. */
export function nativeReasoningCapability(efforts: readonly string[]): ReasoningCapability | null {
  const positive = DESCENDING_EFFORTS.filter((effort) => efforts.includes(effort));
  return normalizeReasoningCapability({
    supportedEfforts: positive,
    defaultEffort: null,
    defaultEnabled: null,
    mandatory: !efforts.includes("none"),
  });
}

function positiveInt(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : null;
}

/** One listed model joined with the table, or `null` when the table says it has no tools. */
export function nativeRow(provider: NativeProviderType, listed: NativeListedModel): NativeModelRow | null {
  const known = lookupModel(provider, listed.id);
  if (known?.supportsTools === false) return null;
  const tableWindow = positiveInt(known?.contextWindow);
  const contextLength = tableWindow ?? positiveInt(listed.contextWindow);
  return {
    option: {
      modelId: listed.id,
      contextLength,
      maxOutputTokens: positiveInt(known?.maxOutputTokens) ?? positiveInt(listed.maxOutputTokens),
      pricingInputPerMillion: known?.price ? usdDecimalFromNumber(known.price.inputPerM) : null,
      pricingOutputPerMillion: known?.price ? usdDecimalFromNumber(known.price.outputPerM) : null,
      toolSupport: "supported",
    },
    displayName: listed.displayName.trim().length > 0 ? listed.displayName.trim() : listed.id,
    reasoning: nativeReasoningCapability(listed.efforts),
    pickable: provider === "anthropic" ? contextLength !== null : tableWindow !== null,
  };
}

async function listFromProvider(
  provider: NativeProviderType,
  apiKey: string,
  signal: AbortSignal | undefined,
): Promise<readonly NativeListedModel[]> {
  if (provider === "anthropic") {
    const { listAnthropicModels } = await import("@vex-agent/inference/anthropic/models.js");
    return (await listAnthropicModels(apiKey, signal)).map((row) => ({ ...row, efforts: row.reasoning.efforts }));
  }
  const { listGeminiModels } = await import("@vex-agent/inference/gemini/models.js");
  return (await listGeminiModels(apiKey, signal)).map((row) => ({ ...row, efforts: row.reasoning.efforts }));
}

/** Every usable model the key can see, as rows. Throws the adapter's lean error on failure. */
export async function loadNativeModelRows(
  provider: NativeProviderType,
  apiKey: string,
  signal: AbortSignal | undefined,
  deps: NativeCatalogDeps = {},
): Promise<NativeModelRow[]> {
  const listed = await (deps.list ?? listFromProvider)(provider, apiKey, signal);
  const rows: NativeModelRow[] = [];
  const seen = new Set<string>();
  for (const entry of listed) {
    if (!MODEL_ID_PATTERN.test(entry.id) || seen.has(entry.id)) continue;
    seen.add(entry.id);
    const row = nativeRow(provider, entry);
    if (row !== null) rows.push(row);
    if (rows.length >= PROVIDER_MODEL_CATALOG_MAX) break;
  }
  return rows;
}

/** Add key's answer: the rows in the endpoint list's shape. */
export function nativeCatalogResult(rows: readonly NativeModelRow[]): ProviderListOpenAICompatibleModelsResult {
  return { models: rows.map((row) => row.option), source: "endpoint", priceTableDate: priceTableDate() };
}
