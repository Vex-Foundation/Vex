/**
 * `chat.submit` model pick check (F06): a pick reaches the engine only when
 * it names the backend the engine talks to NOW and a model that backend's
 * catalogue lists (tool-capable rows only, the list the picker offers).
 *
 * Main is the authority, the renderer's menu only a convenience: a stale
 * menu after a backend switch, or a hand-built IPC call, is refused here
 * with copy that names the model, before the engine writes anything.
 *
 * NO NEW `VexErrorCode` (same rule as `engine-failure-copy.ts`): a refused
 * pick is `validation.invalid_input` with an actionable message; an
 * unreadable catalogue is the retryable `provider.unavailable`.
 */

import type { VexError } from "@shared/ipc/result.js";
import type { SessionModelPick } from "@shared/schemas/models.js";
import { log } from "../../logger/index.js";
import {
  activeInferenceProviderMode,
  activeOpenAICompatiblePreset,
  activeProviderDisplayName,
} from "../../vex-cloud/active-mode.js";

const BACKEND_NAME: Readonly<Record<SessionModelPick["provider"], string>> = {
  openrouter: "OpenRouter",
  vexcloud: "Vex Inference",
  "openai-compatible": "your own provider",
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

/** `null` when the pick may run; otherwise the error to return. */
export async function checkModelPick(
  pick: SessionModelPick,
  correlationId: string,
  signal: AbortSignal,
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
    if (await isRunnableOpenAICompatibleModel(pick.modelId)) return null;
    return refusedPick(
      correlationId,
      `Vex does not know the context window of ${pick.modelId} on ${backendName}. Make it the default model in Settings > Inference (where you can enter its window), then send.`,
    );
  }
  try {
    const { loadProviderModelCatalog } = await import("../../onboarding/provider-model-catalog.js");
    const catalog = await loadProviderModelCatalog({ source: backend, signal });
    if (catalog.models.some((row) => row.modelId === pick.modelId)) return null;
  } catch (cause) {
    if (cause instanceof Error && cause.name === "AbortError") throw cause;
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
  return refusedPick(
    correlationId,
    `${backendName} does not offer ${pick.modelId}. Pick another model, then send.`,
  );
}
