/**
 * A chat's chosen source, as main reads it (VEX Cloud's per-chat key): which
 * of the user's saved own keys a chat's pick names, or Vex Inference, and
 * whether that source can run now.
 *
 * ONE LIST. Main reads the keys the way the engine does
 * (`ownModelKeysFromEnv`: the vault mirrors `OWN_MODEL_KEYS` into the
 * environment while unlocked), so the pick check, the picker's list and the
 * turn always agree on which keys exist and which are verified. Reading the
 * list never writes it.
 *
 * THE DEFAULT. A source that is what the account runs now (the default key
 * while chats run on own keys, Vex Inference while they run there) is the
 * default: `normalizeChatPick` drops it, so the session follows the account's
 * default, and an old pick without a source means the same.
 *
 * SECRETS. A key's secret never leaves main: `endpointOfKey` hands it to the
 * transport only, and nothing here logs a key, an address or a model.
 */

import { loadEnvConfig } from "@vex-agent/inference/config.js";
import {
  ownKeyProviderName,
  ownModelKeysFromEnv,
  presetOfOwnKey,
  type OwnModelKey,
  type OwnModelKeys,
} from "@vex-agent/inference/own-keys.js";
import { getOpenAICompatiblePreset } from "@vex-agent/inference/openai-compatible/presets.js";
import type { ModelSource, SessionModelPick } from "@shared/schemas/models.js";
import { activeInferenceProviderMode, type ActiveOpenAICompatibleEndpoint } from "../vex-cloud/active-mode.js";

/** Why a chosen source cannot run now (a missing model is the list's to say). */
export type ChatSourceStale = "key_removed" | "key_unverified" | "signed_out";

export type ChatSourceState =
  /** What the account runs now. */
  | { readonly kind: "default" }
  | { readonly kind: "key"; readonly key: OwnModelKey; readonly name: string }
  | { readonly kind: "vex"; readonly name: "Vex Inference" }
  | { readonly kind: "stale"; readonly reason: ChatSourceStale; readonly name: string | null };

export interface ChatSourceInputs {
  readonly list?: OwnModelKeys;
  readonly signedIn?: boolean;
  readonly active?: ReturnType<typeof activeInferenceProviderMode>;
}

/** "Your Groq key". */
export function keyDisplayName(key: OwnModelKey): string {
  return `Your ${ownKeyProviderName(key.provider)} key`;
}

/** Whether a Vex Inference sign-in is stored (the session bearer, mirrored while unlocked). */
export function vexInferenceSignedIn(): boolean {
  return loadEnvConfig().vexCloudSessionToken !== null;
}

/** What `source` is now: the default, a runnable key or Vex Inference, or stale and why. */
export function chatSourceState(source: ModelSource, inputs: ChatSourceInputs = {}): ChatSourceState {
  const active = inputs.active ?? activeInferenceProviderMode();
  if (source.kind === "vex") {
    if (active === "vexcloud") return { kind: "default" };
    return (inputs.signedIn ?? vexInferenceSignedIn())
      ? { kind: "vex", name: "Vex Inference" }
      : { kind: "stale", reason: "signed_out", name: "Vex Inference" };
  }
  const list = inputs.list ?? ownModelKeysFromEnv();
  const key = list.keys.find((entry) => entry.id === source.keyId);
  if (key === undefined) return { kind: "stale", reason: "key_removed", name: null };
  if (active !== "vexcloud" && key.id === list.defaultId) return { kind: "default" };
  const name = keyDisplayName(key);
  return key.status === "verified" ? { kind: "key", key, name } : { kind: "stale", reason: "key_unverified", name };
}

/** The pick as the engine should see it: a source that is the default is dropped. */
export function normalizeChatPick(pick: SessionModelPick, inputs: ChatSourceInputs = {}): SessionModelPick {
  if (pick.source === undefined) return pick;
  if (chatSourceState(pick.source, inputs).kind !== "default") return pick;
  return { provider: pick.provider, modelId: pick.modelId };
}

/**
 * Where an OpenAI-compatible key's requests go, with what key: the preset's
 * own address or the key's checked Custom address. `null` for a key of
 * another kind, or a Custom key without an address.
 */
export function endpointOfKey(key: OwnModelKey): ActiveOpenAICompatibleEndpoint | null {
  const presetId = presetOfOwnKey(key.provider);
  if (presetId === null) return null;
  const preset = getOpenAICompatiblePreset(presetId);
  const baseUrl = preset.baseUrl ?? key.baseUrl;
  return baseUrl === null ? null : { preset, baseUrl, apiKey: key.apiKey };
}
