/**
 * The model list for the user's own (OpenAI-compatible) endpoint: its
 * `/models`, joined with the bundled, dated models.dev table for context
 * window, output cap, price and tool support.
 *
 *   - A model the table says CANNOT call tools is dropped: every agent turn
 *     carries tools.
 *   - A model the table does not know (every local and Custom model, and a
 *     hosted model newer than the table) is kept and marked "tool support
 *     unknown"; it has no window (the form asks for one) and no price (its
 *     cost is shown as unknown, never as $0).
 *   - An endpoint with no `/models` (404 or 405) is not an error: the preset's
 *     suggestions are shown and any id may be typed.
 *
 * The request goes through the engine's transport: the address rule, the
 * Bearer-only key and the refusal to follow a redirect all apply, and it is
 * sent once. Ids from the endpoint are untrusted text: trimmed, bounded,
 * de-duplicated and capped in count.
 */

import { getModels } from "@vex-agent/inference/openai-compatible/transport.js";
import type { OpenAICompatiblePreset } from "@vex-agent/inference/openai-compatible/presets.js";
import { lookupModel, priceTableDate } from "@vex-agent/inference/model-data/lookup.js";
import { readProviderErrorSignal } from "@vex-agent/inference/provider-error.js";
import {
  PROVIDER_MODEL_CATALOG_MAX,
  type OpenAICompatibleModelOption,
  type ProviderListOpenAICompatibleModelsResult,
} from "@shared/schemas/provider.js";
import { usdDecimalFromNumber } from "@shared/usd-per-million.js";

const MAX_MODEL_ID_LENGTH = 200;
/** Ids are printable text with no whitespace; anything else is dropped. */
const MODEL_ID_PATTERN = /^[\x21-\x7e]+$/;

export interface OpenAICompatibleCatalogInput {
  readonly preset: OpenAICompatiblePreset;
  readonly baseUrl: string;
  /** A SECRET, or `null` for a keyless endpoint. */
  readonly apiKey: string | null;
  readonly signal?: AbortSignal;
  /** Injected for tests. */
  readonly fetch?: typeof fetch;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The `id`s of a `/models` body (`{ data: [{ id }] }`, or a bare array). */
export function modelIdsFromWire(raw: unknown): string[] {
  const list = isRecord(raw) && Array.isArray(raw.data) ? raw.data : Array.isArray(raw) ? raw : [];
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const entry of list) {
    const id = isRecord(entry) && typeof entry.id === "string" ? entry.id.trim() : "";
    if (id.length === 0 || id.length > MAX_MODEL_ID_LENGTH || !MODEL_ID_PATTERN.test(id)) continue;
    if (seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }
  return ids;
}

function positiveInt(value: number | null): number | null {
  return value !== null && Number.isInteger(value) && value > 0 ? value : null;
}

/** One id joined with the table, or `null` when the table says it has no tools. */
export function modelOption(presetId: string, modelId: string): OpenAICompatibleModelOption | null {
  const known = lookupModel(presetId, modelId);
  if (known?.supportsTools === false) return null;
  return {
    modelId,
    contextLength: positiveInt(known?.contextWindow ?? null),
    maxOutputTokens: positiveInt(known?.maxOutputTokens ?? null),
    pricingInputPerMillion: known?.price ? usdDecimalFromNumber(known.price.inputPerM) : null,
    pricingOutputPerMillion: known?.price ? usdDecimalFromNumber(known.price.outputPerM) : null,
    toolSupport: known?.supportsTools === true ? "supported" : "unknown",
  };
}

/**
 * Whether a session may pick this row: the table knows BOTH its window and
 * that it calls tools, so no session runs on a guessed window. The picker's
 * list (`models.listAvailable`) and the pick check (`chat.submit`) read this
 * one rule.
 */
export function isPickableEndpointRow(row: OpenAICompatibleModelOption): boolean {
  return row.contextLength !== null && row.toolSupport === "supported";
}

/** The preset's suggestions first, then the rest alphabetically. */
function ordered(preset: OpenAICompatiblePreset, ids: readonly string[]): string[] {
  const suggested = preset.suggestedModels.filter((id) => ids.includes(id));
  const rest = ids.filter((id) => !preset.suggestedModels.includes(id)).sort((a, b) => a.localeCompare(b));
  return [...suggested, ...rest];
}

function optionsFor(preset: OpenAICompatiblePreset, ids: readonly string[]): OpenAICompatibleModelOption[] {
  const options: OpenAICompatibleModelOption[] = [];
  for (const id of ordered(preset, ids)) {
    const option = modelOption(preset.id, id);
    if (option !== null) options.push(option);
    if (options.length >= PROVIDER_MODEL_CATALOG_MAX) break;
  }
  return options;
}

/**
 * List the endpoint's tool-capable models. Throws the transport's named error
 * on any failure other than "this endpoint has no model list".
 */
export async function loadOpenAICompatibleModelCatalog(
  input: OpenAICompatibleCatalogInput,
): Promise<ProviderListOpenAICompatibleModelsResult> {
  const priceDate = priceTableDate();
  let raw: unknown;
  try {
    raw = await getModels(
      { baseUrl: input.baseUrl, apiKey: input.apiKey, providerName: input.preset.displayName },
      input.signal,
      { ...(input.fetch !== undefined && { fetch: input.fetch }) },
    );
  } catch (cause) {
    const status = readProviderErrorSignal(cause).status;
    if (status === 404 || status === 405) {
      return { models: optionsFor(input.preset, input.preset.suggestedModels), source: "suggested", priceTableDate: priceDate };
    }
    throw cause;
  }
  return { models: optionsFor(input.preset, modelIdsFromWire(raw)), source: "endpoint", priceTableDate: priceDate };
}
