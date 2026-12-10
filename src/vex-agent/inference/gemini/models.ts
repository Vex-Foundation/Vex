/**
 * The Gemini models a key can use, from the Models API
 * (`GET v1beta/models`). Free to read; never retried. Kept: models whose id
 * starts `gemini-` and that can `generateContent`, minus the image, speech,
 * embedding, live and audio variants a chat cannot run on (the same filter
 * VEX Cloud applies).
 */

import type { Model } from "@google/genai";

import { withDeadline } from "../native/fetch.js";
import { geminiReasoningOf, type GeminiReasoning } from "./capabilities.js";
import { createGeminiClient, type GeminiClientOptions } from "./client.js";
import { geminiError } from "./errors.js";

const MODELS_DEADLINE_MS = 15_000;
/** Upper bound on rows read from the list. */
const MAX_ROWS = 2_000;

const EXCLUDED = /image|tts|embedding|nano-banana|omni|live|audio/;

export interface GeminiModelRow {
  readonly id: string;
  readonly displayName: string;
  readonly contextWindow: number | null;
  readonly maxOutputTokens: number | null;
  readonly reasoning: GeminiReasoning;
}

function positive(value: number | undefined): number | null {
  return value !== undefined && Number.isSafeInteger(value) && value > 0 ? value : null;
}

/** `models/gemini-2.5-pro` -> `gemini-2.5-pro`. */
export function geminiModelId(name: string | undefined): string | null {
  if (name === undefined) return null;
  const id = name.startsWith("models/") ? name.slice("models/".length) : name;
  return /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(id) ? id : null;
}

export function isUsableGeminiModel(model: Pick<Model, "name" | "supportedActions">): boolean {
  const id = geminiModelId(model.name);
  if (id === null || !id.startsWith("gemini-") || EXCLUDED.test(id)) return false;
  return (model.supportedActions ?? []).includes("generateContent");
}

export function geminiRowOf(model: Model): GeminiModelRow | null {
  const id = geminiModelId(model.name);
  if (id === null) return null;
  return {
    id,
    displayName: (model.displayName ?? id).slice(0, 120),
    contextWindow: positive(model.inputTokenLimit),
    maxOutputTokens: positive(model.outputTokenLimit),
    reasoning: geminiReasoningOf(id, model.thinking ?? null),
  };
}

export async function listGeminiModels(
  apiKey: string,
  signal?: AbortSignal,
  options: GeminiClientOptions = {},
): Promise<GeminiModelRow[]> {
  const client = createGeminiClient(apiKey, options);
  const timed = withDeadline(signal, MODELS_DEADLINE_MS);
  const rows: GeminiModelRow[] = [];
  try {
    const pager = await client.models.list({ config: { pageSize: 1000, abortSignal: timed.signal } });
    let seen = 0;
    for await (const model of pager) {
      seen += 1;
      if (seen > MAX_ROWS) break;
      if (!isUsableGeminiModel(model)) continue;
      const row = geminiRowOf(model);
      if (row !== null) rows.push(row);
    }
  } catch (err) {
    throw geminiError(err, {
      operation: "model list",
      apiKey,
      callerSignal: signal,
      deadline: timed.deadline,
      streamOpened: false,
    });
  }
  return rows;
}
