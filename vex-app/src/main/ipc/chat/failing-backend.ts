/**
 * Which backend a failed chat turn ran on, so its error copy names the right
 * account: the account's default, or the chat's chosen key or Vex Inference
 * (`models/chat-source.ts`). The pick sent with this turn decides; without
 * one, the session's saved pick does. Best-effort: anything unreadable names
 * the default, as before chosen sources existed.
 */

import type { InferenceProviderMode } from "@shared/engine-error-classification.js";
import type { SessionModelPick } from "@shared/schemas/models.js";
import { backendOfOwnKey } from "@vex-agent/inference/own-keys.js";
import { getSessionModelPick } from "../../database/sessions-db.js";
import { chatSourceState, endpointOfKey, type ChatSourceInputs } from "../../models/chat-source.js";

export interface FailingBackend {
  readonly mode: InferenceProviderMode;
  readonly name: string | null;
}

export async function failingBackend(
  sessionId: string,
  requested: SessionModelPick | undefined,
  fallback: FailingBackend,
  inputs: ChatSourceInputs = {},
  readPick?: typeof getSessionModelPick,
): Promise<FailingBackend> {
  try {
    return await chosenBackend(sessionId, requested, fallback, inputs, readPick ?? getSessionModelPick);
  } catch {
    // Copy for an error must never fail on its own: the default's names.
    return fallback;
  }
}

async function chosenBackend(
  sessionId: string,
  requested: SessionModelPick | undefined,
  fallback: FailingBackend,
  inputs: ChatSourceInputs,
  readPick: typeof getSessionModelPick,
): Promise<FailingBackend> {
  let source = requested?.source;
  if (requested === undefined) {
    const saved = await readPick(sessionId);
    source = saved.ok ? saved.data?.source : undefined;
  }
  if (source === undefined) return fallback;
  const state = chatSourceState(source, inputs);
  if (state.kind === "vex") return { mode: "vexcloud", name: "Vex Inference" };
  if (state.kind !== "key") return fallback;
  const backend = backendOfOwnKey(state.key.provider);
  switch (backend) {
    case "openrouter":
      return { mode: "openrouter", name: "OpenRouter" };
    case "openai-compatible":
      return { mode: "openai-compatible", name: endpointOfKey(state.key)?.preset.displayName ?? null };
    case "anthropic":
      return { mode: "anthropic", name: "Anthropic" };
    case "gemini":
      return { mode: "gemini", name: "Google Gemini" };
    default:
      // A kind this copy has no words for names the default, as before.
      return fallback;
  }
}
