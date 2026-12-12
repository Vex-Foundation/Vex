/**
 * The model picker's sources (VEX Cloud's per-chat key; H3-DESKTOP.md
 * section 1.8): what a chat may run on and what it could run on once a key
 * is set up, read from the key list (`keys.list`, a view, never a key).
 *
 * ONE LIST, RUNNABLE FIRST. The panel lists every source that can run now,
 * each under its own head, then what cannot, greyed:
 *   1. the default (the default key while chats run on own keys, Vex
 *      Inference while they run there), tagged DEFAULT;
 *   2. every other VERIFIED key, in the order Settings, Models lists them;
 *   3. Vex Inference while chats run on own keys and it has a sign-in;
 *   then the rest, one muted line each, no models and never pickable (the
 *   panel draws 5 under NEEDS A CHECK, then 4 and 6 under ADD A DIRECT KEY):
 *   4. Vex Inference without a sign-in ("Connect", to its sign-in);
 *   5. every saved key that is not verified now, "{Provider} key" and its
 *      state word ("Check failed", "Not checked"), with "Check";
 *   6. every hosted provider with no key at all, in Add key's order, with
 *      "Connect": Add key open on that provider.
 * Picking a row of a source sets the chat's source and model in one step, so
 * no separate source switch is needed.
 *
 * WHAT STANDS IN when the chosen key refuses a turn before any charge
 * (`inference/own-key-members.ts`, Cloud's fallback order): the default key,
 * then the other verified keys in list order, then Vex Inference when
 * Fallback is on. A key on the same account as the chosen one is left out,
 * as far as the view can tell (same provider, address and last four). A
 * chat on Vex Inference runs alone.
 */

import type { JSX } from "react";
import type { ModelSource } from "@shared/schemas/models.js";
import {
  HOSTED_KEY_PROVIDERS,
  ownKeyProviderInfo,
  type OwnKeyProviderId,
  type OwnKeysState,
  type OwnKeyView,
} from "@shared/schemas/own-model-keys.js";
import { OwnKeyMark } from "../../models/OwnKeyMark.js";
import { keyName } from "../../models/own-key-view.js";
import { ComposerModelGlyph } from "./ComposerModelGlyph.js";

/** A source that can run a chat now. */
export interface RunnableSource {
  /** `default`, `vex` or `key:{id}`: stable across renders. */
  readonly id: string;
  /** `null`: the default. */
  readonly source: ModelSource | null;
  readonly name: string;
  /** The saved key the source is; `null` for Vex Inference. */
  readonly key: OwnKeyView | null;
  readonly isDefault: boolean;
}

/** Why a source cannot run now. */
export type UnsetReason = "not_set" | "check_failed" | "not_checked" | "signed_out";

/** A source the panel shows as a line: to check, or to set up. */
export interface UnsetSource {
  readonly id: string;
  readonly name: string;
  /** The provider its mark and Connect come from; `null` for Vex Inference. */
  readonly provider: OwnKeyProviderId | null;
  /** The saved key it is, for a key that is not verified now. */
  readonly key: OwnKeyView | null;
  readonly reason: UnsetReason;
}

export interface PickerSources {
  readonly runnable: readonly RunnableSource[];
  readonly unset: readonly UnsetSource[];
}

/** "Your Groq key". */
export function keySourceName(key: OwnKeyView): string {
  return `Your ${keyName(key)} key`;
}

/** A source's stable id. */
export function sourceId(source: ModelSource | null): string {
  return source === null ? "default" : source.kind === "vex" ? "vex" : `key:${source.keyId}`;
}

function keySource(key: OwnKeyView, isDefault: boolean): RunnableSource {
  const source: ModelSource | null = isDefault ? null : { kind: "key", keyId: key.id };
  return { id: sourceId(source), source, name: keySourceName(key), key, isDefault };
}

const VEX_DEFAULT: RunnableSource = { id: "default", source: null, name: "Vex Inference", key: null, isDefault: true };
const VEX_CHOSEN: RunnableSource = { id: "vex", source: { kind: "vex" }, name: "Vex Inference", key: null, isDefault: false };

/**
 * Every source in the panel's order: what can run now, then what cannot.
 * Empty while the key list is unread or nothing is set up (the panel then
 * shows the default's list alone).
 *
 * What can run: the source the chat runs on now first (`current`, `null` for
 * the default and on the welcome), then the default when it is another
 * source, then the other verified keys in Settings order, then Vex Inference.
 */
export function pickerSources(keys: OwnKeysState | null, current: ModelSource | null = null): PickerSources {
  if (keys === null || keys.active === "none") return { runnable: [], unset: [] };
  const signedIn = keys.fallback.blocked !== "vex_signed_out";
  const defaultKey = keys.active === "own" ? (keys.keys.find((key) => key.id === keys.defaultId) ?? null) : null;
  const others = keys.keys.filter((key) => key !== defaultKey);
  const listed: RunnableSource[] = [
    ...(keys.active === "vex" ? [VEX_DEFAULT] : defaultKey === null ? [] : [keySource(defaultKey, true)]),
    ...others.filter((key) => key.status === "verified").map((key) => keySource(key, false)),
    ...(keys.active === "own" && signedIn ? [VEX_CHOSEN] : []),
  ];
  const currentId = sourceId(current);
  const runnable = [
    ...listed.filter((entry) => entry.id === currentId),
    ...listed.filter((entry) => entry.id !== currentId),
  ];
  const unset: UnsetSource[] = [
    ...(keys.active === "own" && !signedIn
      ? [{ id: "unset:vex", name: "Vex Inference", provider: null, key: null, reason: "signed_out" as const }]
      : []),
    ...others
      .filter((key) => key.status !== "verified")
      .map((key) => ({
        id: `unset:key:${key.id}`,
        name: `${keyName(key)} key`,
        provider: key.provider,
        key,
        reason: key.status === "failed" ? ("check_failed" as const) : ("not_checked" as const),
      })),
    ...HOSTED_KEY_PROVIDERS.filter((provider) => !keys.keys.some((key) => key.provider === provider)).map((provider) => ({
      id: `unset:${provider}`,
      name: ownKeyProviderInfo(provider).name,
      provider,
      key: null,
      reason: "not_set" as const,
    })),
  ];
  return { runnable, unset };
}

/** The word a saved key's line says about its check; `null` for a provider with no key and Vex Inference. */
export function unsetStateWord(reason: UnsetReason): string | null {
  switch (reason) {
    case "check_failed":
      return "Check failed";
    case "not_checked":
      return "Not checked";
    case "signed_out":
    case "not_set":
      return null;
  }
}

/**
 * The link a greyed line offers and where it goes: Connect opens Add key on
 * the provider (or Vex Inference's sign-in); Check opens the saved keys.
 */
export function unsetAction(source: UnsetSource): {
  readonly label: string;
  readonly side: "vex" | "keys";
  readonly addKey: OwnKeyProviderId | null;
} {
  switch (source.reason) {
    case "signed_out":
      return { label: "Connect", side: "vex", addKey: null };
    case "check_failed":
    case "not_checked":
      return { label: "Check", side: "keys", addKey: null };
    case "not_set":
      return { label: "Connect", side: "keys", addKey: source.provider };
  }
}

/** What a greyed line matches a search on: the provider's name, as it has no models. */
export function unsetSearchName(source: UnsetSource): string {
  return source.provider === null ? source.name : ownKeyProviderInfo(source.provider).name;
}

function sameAccount(a: OwnKeyView, b: OwnKeyView): boolean {
  return a.provider === b.provider && a.host === b.host && a.keyTail !== null && a.keyTail === b.keyTail;
}

export interface Backups {
  /** "When the default key fails" or "When this key fails". */
  readonly title: string;
  readonly keys: readonly OwnKeyView[];
  /** Vex Inference's model when Fallback stands in; `null` when it does not. */
  readonly fallback: string | null;
}

/** What answers a turn the chat's source refuses before any charge, in order; `null` when nothing does. */
export function backupsFor(keys: OwnKeysState | null, view: ModelSource | null): Backups | null {
  if (keys === null) return null;
  const fallback = keys.fallback.on && keys.fallback.model !== null ? keys.fallback.model : null;
  if (view?.kind === "vex" || (view === null && keys.active === "vex")) return null;
  const verified = keys.keys.filter((key) => key.status === "verified");
  if (view === null) {
    const others = verified.filter((key) => key.id !== keys.defaultId);
    return others.length > 0 || fallback !== null ? { title: "When the default key fails", keys: others, fallback } : null;
  }
  const chosen = keys.keys.find((key) => key.id === view.keyId);
  if (chosen === undefined) return null;
  const defaultKey = verified.find((key) => key.id === keys.defaultId);
  const ordered = [
    ...(defaultKey === undefined ? [] : [defaultKey]),
    ...verified.filter((key) => key.id !== keys.defaultId),
  ].filter((key) => key.id !== chosen.id && !sameAccount(key, chosen));
  return ordered.length > 0 || fallback !== null ? { title: "When this key fails", keys: ordered, fallback } : null;
}

/** The mark a source's head shows: the key's provider, or Vex Inference's. */
export function SourceMark({ provider }: { readonly provider: OwnKeyProviderId | null }): JSX.Element {
  return provider === null ? <ComposerModelGlyph provider="vexcloud" /> : <OwnKeyMark provider={provider} size={14} />;
}

/** Why the session's saved source no longer runs, as the panel says it. */
export function staleSourceText(reason: "key_removed" | "key_unverified" | "signed_out", name: string | null): string {
  switch (reason) {
    case "key_removed":
      return "This chat ran on a key that is no longer in your list. It runs on the default until you pick again.";
    case "key_unverified":
      return `This chat ran on ${name?.replace(/^Your /, "your ") ?? "a key"}, which is not verified now. It runs on the default until you pick again.`;
    case "signed_out":
      return "This chat ran on Vex Inference, which needs a sign-in. It runs on the default until you pick again.";
  }
}
