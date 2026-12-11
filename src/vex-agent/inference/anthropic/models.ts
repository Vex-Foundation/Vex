/**
 * The Claude models a key can use, and what each accepts, from the Models API
 * (`GET /v1/models`, `GET /v1/models/{id}`). Both reads are free; neither is
 * retried. A model's capabilities are cached per model id for an hour (a
 * failed read for a minute), so a turn's `loadConfig` does not add a round
 * trip each time.
 */

import type Anthropic from "@anthropic-ai/sdk";

import { MODEL_CONFIG_CACHE_TTL_MS } from "../config.js";
import { withDeadline } from "../native/fetch.js";
import { anthropicReasoningOf, type AnthropicReasoning } from "./capabilities.js";
import { createAnthropicClient, type AnthropicClientOptions } from "./client.js";
import { anthropicError } from "./errors.js";

type ModelInfo = Anthropic.Models.ModelInfo;

/** Deadline for one Models API read. */
const MODELS_DEADLINE_MS = 15_000;
/** How long a failed capability read is remembered before trying again. */
const FAILED_READ_TTL_MS = 60_000;
/** Upper bound on pages read from the list. */
const MAX_PAGES = 20;

export interface AnthropicModelRow {
  readonly id: string;
  readonly displayName: string;
  readonly contextWindow: number | null;
  readonly maxOutputTokens: number | null;
  readonly reasoning: AnthropicReasoning;
}

function positive(value: number | null): number | null {
  return value !== null && Number.isSafeInteger(value) && value > 0 ? value : null;
}

export function rowOf(info: ModelInfo): AnthropicModelRow {
  return {
    id: info.id,
    displayName: info.display_name.slice(0, 120),
    contextWindow: positive(info.max_input_tokens),
    maxOutputTokens: positive(info.max_tokens),
    reasoning: anthropicReasoningOf(info),
  };
}

/** Whether a listed model is one a chat can run on. */
export function isUsableAnthropicModel(info: Pick<ModelInfo, "id" | "lifecycle">): boolean {
  return /^claude-/.test(info.id) && info.lifecycle !== "retired";
}

/** Every usable model the key can see, newest first as the API lists them. */
export async function listAnthropicModels(
  apiKey: string,
  signal?: AbortSignal,
  options: AnthropicClientOptions = {},
): Promise<AnthropicModelRow[]> {
  const client = createAnthropicClient(apiKey, options);
  const timed = withDeadline(signal, MODELS_DEADLINE_MS);
  const rows: AnthropicModelRow[] = [];
  try {
    let page = await client.models.list({ limit: 1000 }, { signal: timed.signal });
    for (let read = 1; ; read++) {
      for (const info of page.data) {
        if (isUsableAnthropicModel(info)) rows.push(rowOf(info));
      }
      if (!page.hasNextPage() || read >= MAX_PAGES) break;
      page = await page.getNextPage();
    }
  } catch (err) {
    throw anthropicError(err, {
      operation: "model list",
      apiKey,
      callerSignal: signal,
      deadline: timed.deadline,
      streamOpened: false,
    });
  }
  return rows;
}

interface CachedInfo {
  readonly info: ModelInfo | null;
  readonly at: number;
}

const capabilityCache = new Map<string, CachedInfo>();

/** Forget every cached capability read (tests). */
export function clearAnthropicModelCache(): void {
  capabilityCache.clear();
}

/**
 * One model's Models API row, cached. `null` when it could not be read: the
 * caller then treats the model's reasoning surface as unknown (no effort is
 * sent), never guesses.
 */
export async function retrieveAnthropicModel(
  client: Anthropic,
  model: string,
  now: number = Date.now(),
): Promise<ModelInfo | null> {
  const cached = capabilityCache.get(model);
  if (cached !== undefined) {
    const ttl = cached.info === null ? FAILED_READ_TTL_MS : MODEL_CONFIG_CACHE_TTL_MS;
    if (now - cached.at < ttl) return cached.info;
  }
  let info: ModelInfo | null = null;
  try {
    info = await client.models.retrieve(model, null, { signal: AbortSignal.timeout(MODELS_DEADLINE_MS) });
  } catch {
    info = null;
  }
  capabilityCache.set(model, { info, at: now });
  return info;
}
