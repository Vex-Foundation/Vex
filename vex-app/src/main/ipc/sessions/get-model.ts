/**
 * `vex.sessions.getModel` — the model a session's next turn runs on (F06).
 *
 * The session's own pick (`sessions.model_*`, written by the engine when a
 * chat turn carries one) when it was made under the ACTIVE backend:
 * `source: "session"`. Otherwise the global default from `AGENT_PROVIDER` +
 * `AGENT_MODEL` in `process.env` (loaded after vault unlock by the
 * onboarding flow): `source: "global_default"`. A pick made under the other
 * backend reads as the default here, because that is what the next turn
 * runs (and says so in a notice). When the env values are absent:
 * `source: "unconfigured"`. The composer reads this to show and pick the
 * model.
 *
 * A CHOSEN SOURCE (VEX Cloud's per-chat key). A pick naming a saved key or
 * Vex Inference that can run now reads as the session's, on any backend,
 * with `pickSource`. One that cannot (the key was removed or is not
 * verified, Vex Inference has no sign-in) reads as the default, which is
 * what the next turn runs, with `pickSourceStale` saying why, so the picker
 * can say so. A source that is the default reads as a pick without one.
 */

import { CH } from "@shared/ipc/channels.js";
import { ok, type Result } from "@shared/ipc/result.js";
import {
  sessionGetModelInputSchema,
  sessionModelDtoSchema,
  type SessionModelDto,
} from "@shared/schemas/sessions.js";
import { getSessionModelPick, type SessionModelPickRow } from "../../database/sessions-db.js";
import { log } from "../../logger/index.js";
import { registerHandler } from "../register-handler.js";
import { resolveReasoningCapability } from "../reasoning-capability-resolver.js";
import { activeInferenceProviderMode } from "../../vex-cloud/active-mode.js";
import { backendOfOwnKey, presetOfOwnKey } from "@vex-agent/inference/own-keys.js";
import { chatSourceState, type ChatSourceStale } from "../../models/chat-source.js";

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
  if (provider !== null && provider.length > PROVIDER_ID_MAX) {
    return { provider: null, model };
  }
  if (model !== null && model.length > MODEL_ID_MAX) {
    return { provider, model: null };
  }
  return { provider, model };
}

interface ActivePick {
  /** The pick the next turn runs, or `null` for the default. */
  readonly pick: SessionModelPickRow | null;
  /** Where a chosen source's model is read, when it is not the active backend. */
  readonly on?: { readonly backend: "openrouter" | "vexcloud" | "openai-compatible"; readonly presetId: string | null };
  /** The pick's source cannot run now: why. */
  readonly stale: { readonly pick: SessionModelPickRow; readonly reason: ChatSourceStale } | null;
}

/**
 * The session's pick when the next turn runs it: one made under the backend
 * the engine talks to now, or one on a chosen source that can run now.
 * Best-effort: a failed read shows the default, which is also what the
 * engine runs when its own read fails.
 */
async function readActivePick(sessionId: string): Promise<ActivePick> {
  const outcome = await getSessionModelPick(sessionId);
  if (!outcome.ok) {
    log.warn(`[ipc:vex:sessions:getModel] pick read failed sessionId=${sessionId}`);
    return { pick: null, stale: null };
  }
  const pick = outcome.data;
  if (pick === null) return { pick: null, stale: null };
  if (pick.source !== undefined) {
    const state = chatSourceState(pick.source);
    if (state.kind === "stale") return { pick: null, stale: { pick, reason: state.reason } };
    if (state.kind === "vex") return { pick, on: { backend: "vexcloud", presetId: null }, stale: null };
    if (state.kind === "key") {
      const backend = backendOfOwnKey(state.key.provider);
      return { pick, on: { backend, presetId: presetOfOwnKey(state.key.provider) }, stale: null };
    }
    // The default: as a pick without a source.
    const { source: _default, ...plain } = pick;
    return { pick: plain.provider === activeInferenceProviderMode() ? plain : null, stale: null };
  }
  return { pick: pick.provider === activeInferenceProviderMode() ? pick : null, stale: null };
}

export function registerSessionsGetModelHandler(): () => void {
  return registerHandler({
    channel: CH.sessions.getModel,
    domain: "sessions",
    inputSchema: sessionGetModelInputSchema,
    outputSchema: sessionModelDtoSchema,
    handle: async (input, ctx): Promise<Result<SessionModelDto>> => {
      const { provider, model } = readEnvDefault();
      const active: ActivePick =
        provider !== null && model !== null ? await readActivePick(input.sessionId) : { pick: null, stale: null };
      const pick = active.pick;
      const dto: SessionModelDto =
        pick !== null
          ? {
              sessionId: input.sessionId,
              provider: pick.provider,
              modelId: pick.modelId,
              source: "session",
              updatedAt: pick.updatedAt,
              ...(await resolveReasoningCapability(pick.modelId, ctx.signal, active.on)),
              pickSource: pick.source ?? null,
              pickSourceStale: null,
            }
          : provider !== null && model !== null
          ? {
              sessionId: input.sessionId,
              provider,
              modelId: model,
              source: "global_default",
              updatedAt: null,
              ...(await resolveReasoningCapability(model, ctx.signal)),
              pickSource: active.stale?.pick.source ?? null,
              pickSourceStale: active.stale?.reason ?? null,
            }
          : {
              sessionId: input.sessionId,
              provider: null,
              modelId: null,
              source: "unconfigured",
              updatedAt: null,
              // No configured model — capability is unknowable.
              reasoning: null,
              supportsReasoning: null,
            };
      log.info(
        `[ipc:vex:sessions:getModel] ok sessionId=${input.sessionId} ` +
          `source=${dto.source} supportsReasoning=${String(dto.supportsReasoning)} ` +
          `correlationId=${ctx.requestId}`,
      );
      return ok(dto);
    },
  });
}
