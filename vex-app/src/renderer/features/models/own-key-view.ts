/**
 * Settings > Models, pure view helpers: which side the page opens on, what a
 * key row says about its state, and the reason a failed check gives. No
 * React, no bridge: the components and the tests read these.
 */

import type { ProviderName } from "@shared/schemas/provider.js";
import { ownKeyProviderInfo, type OwnKeyView, type OwnKeysState } from "@shared/schemas/own-model-keys.js";

export type ModelsSide = "vex" | "keys";

/**
 * The side the page opens on: the one a deep link asked for, else the one
 * chats run on now. With nothing set up it opens on Vex Inference, the
 * recommended side.
 */
export function initialSide(requested: ProviderName | null, active: ProviderName | null): ModelsSide {
  const pick = requested ?? active;
  return pick === null || pick === "vexcloud" ? "vex" : "keys";
}

/** The deep-link value a side writes back into the route. */
export function sideRoute(side: ModelsSide): ProviderName {
  return side === "vex" ? "vexcloud" : "openrouter";
}

/** The row's state word. */
export function statusWord(key: OwnKeyView): string {
  switch (key.status) {
    case "verified":
      return "Verified";
    case "failed":
      return "Check failed";
    case "unchecked":
      return "Not checked";
  }
}

/** Why the last check failed, as one sentence; `null` for a verified key. */
export function failureReason(key: OwnKeyView): string | null {
  if (key.status === "verified") return null;
  if (key.status === "unchecked") return "This key has not been checked yet. Check it before it can be used.";
  const name = ownKeyProviderInfo(key.provider).name;
  switch (key.failureCode) {
    case "provider.invalid_api_key":
      return `${name} refused this key. It is not used until a check passes.`;
    case "provider.insufficient_credits":
      return `Your ${name} account has no credit left. It is not used until a check passes.`;
    case "provider.model_unsupported":
      return `${name} does not offer this model to this key. It is not used until a check passes.`;
    case "provider.unavailable":
      return `${name} could not be reached. It is not used until a check passes.`;
    default:
      return `The last check did not pass. This key is not used until one does.`;
  }
}

/** The masked key: four dots and the last four characters, or "No key" for a keyless endpoint. */
export function maskedKey(key: OwnKeyView): string {
  return key.keyTail === null ? "No key" : `••••${key.keyTail}`;
}

/** The row's name: the provider, and the host for a Custom address. */
export function keyName(key: OwnKeyView): string {
  const name = ownKeyProviderInfo(key.provider).name;
  return key.provider === "custom" && key.host !== null ? `${name} (${key.host})` : name;
}

/** Whether chats can be put on the user's own keys now. */
export function canUseOwnKeys(state: OwnKeysState): boolean {
  if (state.active === "own") return false;
  return state.keys.some((key) => key.isDefault && key.status === "verified");
}

export const FALLBACK_SIGNED_OUT = "Sign in to Vex Inference to use it.";
export const FALLBACK_OFF = "Off. Turn it on and, when every key fails, chats continue on Vex Inference, paid from your VEX balance.";
export const FALLBACK_ON =
  "When every key fails, chats continue on Vex Inference, paid from your VEX balance. Missions never switch.";

/**
 * Fallback's line under its switch. Without a Vex Inference sign-in the
 * switch is held, so the line says why first; otherwise it says what on and
 * off do.
 */
export function fallbackLine(state: OwnKeysState): string {
  if (state.fallback.blocked === "vex_signed_out") return FALLBACK_SIGNED_OUT;
  return state.fallback.on ? FALLBACK_ON : FALLBACK_OFF;
}
