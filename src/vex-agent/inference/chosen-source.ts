/**
 * A chat's chosen source (VEX Cloud's per-chat key): the provider a chat
 * turn runs on when its pick names one of the user's saved own keys, or Vex
 * Inference, instead of the account's default.
 *
 * WHAT IS THE DEFAULT. While chats run on own keys, the default key is the
 * registry's provider, so a pick naming it is the default. While chats run on
 * Vex Inference, a pick naming Vex Inference is. Either answers `default`,
 * and the turn runs exactly as a pick without a source.
 *
 * A KEY. Only a key in the list and VERIFIED runs (the same rule the
 * failover applies). It runs on `providerForKey`, the one place a key's kind
 * becomes a provider, and the keys behind it follow VEX Cloud's order
 * (`resolveUserKeyModel`: the picked key, then the rest, default first),
 * then Vex Inference when the user turned Fallback on
 * (`buildChosenKeyMembers`). A move happens only under the failover's rules:
 * a refusal that charged nothing, before the first chunk, never twice to the
 * same account (`key-failover.ts`).
 *
 * VEX INFERENCE. Needs a stored sign-in. It runs alone: Fallback moves a
 * failing KEY to Vex Inference, never the other way.
 *
 * STALE. A key removed or no longer verified, or Vex Inference without a
 * sign-in, answers `stale` with the reason; the caller decides between a
 * refusal (a pick sent with this turn) and the default with a notice (a
 * saved pick), `engine/core/runner/session-model.ts`.
 *
 * Missions never come here: a run's model is its accepted contract's and it
 * runs on the registry's provider alone (`engine/mission/model.ts`).
 *
 * The list is a SECRET (it carries every key). Nothing here logs a key, an
 * address or a model; only ids and reason codes.
 */

import logger from "@utils/logger.js";
import { loadEnvConfig, type EnvConfig } from "./config.js";
import { KeyFailoverProvider } from "./key-failover.js";
import {
  buildChosenKeyMembers,
  ownKeyLabel,
  providerForKey,
  vexInferenceProvider,
  type MemberFactories,
} from "./own-key-members.js";
import { ownModelKeysFromEnv, type OwnModelKeys } from "./own-keys.js";
import type { StaleSourceReason } from "./inference-notice-bus.js";
import type { InferenceProvider } from "./types.js";

/** What a chat runs on when it does not run on the default. */
export type ChosenSource = { readonly kind: "key"; readonly keyId: string } | { readonly kind: "vex" };

/** Why a chosen source cannot run at all (a missing model is the caller's to find). */
export type ChosenSourceStaleReason = Exclude<StaleSourceReason, "model_unavailable">;

export type ChosenSourceResolution<P> =
  /** The source is what the account runs now: the turn runs as a pick without a source. */
  | { readonly kind: "default" }
  | {
      readonly kind: "chosen";
      readonly provider: P;
      /** "Your Groq key", "Vex Inference". */
      readonly name: string;
    }
  | {
      readonly kind: "stale";
      readonly reason: ChosenSourceStaleReason;
      /** "Your Groq key"; `null` when the key is gone. */
      readonly name: string | null;
    };

export interface ChosenSourceInputs {
  readonly base?: EnvConfig;
  readonly list?: OwnModelKeys;
  readonly factories?: MemberFactories;
}

/**
 * Build the provider `source` runs `modelId` on. `activeProviderId` is the
 * registry provider's id (`vexcloud` while chats run on Vex Inference). Never
 * throws: a source that cannot be built answers `stale`.
 */
export async function buildChosenSourceProvider(
  source: ChosenSource,
  activeProviderId: string,
  modelId: string,
  inputs: ChosenSourceInputs = {},
): Promise<ChosenSourceResolution<InferenceProvider>> {
  const base = inputs.base ?? loadEnvConfig();
  if (source.kind === "vex") {
    if (activeProviderId === "vexcloud") return { kind: "default" };
    if (base.vexCloudSessionToken === null) return { kind: "stale", reason: "signed_out", name: "Vex Inference" };
    try {
      return {
        kind: "chosen",
        provider: await vexInferenceProvider(base, modelId, inputs.factories),
        name: "Vex Inference",
      };
    } catch (cause) {
      logger.warn("inference.chosen_source.vex_unbuildable", {
        error: cause instanceof Error ? cause.name : typeof cause,
      });
      return { kind: "stale", reason: "signed_out", name: "Vex Inference" };
    }
  }

  const list = inputs.list ?? ownModelKeysFromEnv();
  const key = list.keys.find((entry) => entry.id === source.keyId);
  if (key === undefined) return { kind: "stale", reason: "key_removed", name: null };
  if (activeProviderId !== "vexcloud" && key.id === list.defaultId) return { kind: "default" };
  const name = ownKeyLabel(key);
  if (key.status !== "verified") return { kind: "stale", reason: "key_unverified", name };

  let primary: InferenceProvider;
  try {
    primary = await providerForKey(base, key, inputs.factories);
  } catch (cause) {
    logger.warn("inference.chosen_source.key_unbuildable", {
      keyId: key.id,
      provider: key.provider,
      error: cause instanceof Error ? cause.name : typeof cause,
    });
    return { kind: "stale", reason: "key_unverified", name };
  }
  const members = await buildChosenKeyMembers(base, list, key, inputs.factories);
  logger.info("inference.chosen_source.key", { keyId: key.id, provider: key.provider, backups: members.length });
  return {
    kind: "chosen",
    provider: members.length === 0 ? primary : new KeyFailoverProvider(primary, members, true),
    name,
  };
}
