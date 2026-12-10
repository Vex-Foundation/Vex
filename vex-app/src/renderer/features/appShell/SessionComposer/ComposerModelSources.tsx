/**
 * The model picker's source switch (VEX Cloud's per-chat key; H3-DESKTOP.md
 * section 1.8): what a chat may run on, read from the key list
 * (`keys.list`, a view, never a key).
 *
 * THE SOURCES, in order: the default first, tagged DEFAULT (the default key
 * while chats run on own keys, Vex Inference while they run there), then
 * every other saved key in the order Settings, Models lists them, then Vex
 * Inference when chats run on own keys. A verified key can be chosen; a key
 * whose check failed, or that was never checked, shows with the reason and
 * cannot be; Vex Inference without a sign-in likewise. Choosing the default
 * is a pick without a source.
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
import { sameModelSource } from "@shared/schemas/models.js";
import type { OwnKeysState, OwnKeyView } from "@shared/schemas/own-model-keys.js";
import { Tag } from "../../../components/ui/stamp.js";
import { OwnKeyMark } from "../../models/OwnKeyMark.js";
import { keyName, maskedKey } from "../../models/own-key-view.js";
import { ComposerModelGlyph } from "./ComposerModelGlyph.js";

export interface ChatSourceRow {
  /** `null`: the default. */
  readonly source: ModelSource | null;
  readonly name: string;
  /** The saved key the row names; `null` for Vex Inference. */
  readonly key: OwnKeyView | null;
  readonly isDefault: boolean;
  /** Why it cannot be chosen now; `null` when it can. */
  readonly blocked: string | null;
}

/** "Your Groq key". */
export function keySourceName(key: OwnKeyView): string {
  return `Your ${keyName(key)} key`;
}

function keyBlocked(key: OwnKeyView): string | null {
  if (key.status === "verified") return null;
  return key.status === "failed"
    ? "Its last check failed. Check it in Settings, Models."
    : "Not checked yet. Check it in Settings, Models.";
}

const VEX_SIGNED_OUT = "Sign in on the Vex Inference side of Settings, Models.";

/** Every source a chat may run on, the default first; empty when nothing is set up. */
export function chatSourceRows(keys: OwnKeysState | null): readonly ChatSourceRow[] {
  if (keys === null || keys.active === "none") return [];
  const signedIn = keys.fallback.blocked !== "vex_signed_out";
  const vexRow = (isDefault: boolean): ChatSourceRow => ({
    source: isDefault ? null : { kind: "vex" },
    name: "Vex Inference",
    key: null,
    isDefault,
    blocked: isDefault || signedIn ? null : VEX_SIGNED_OUT,
  });
  const keyRow = (key: OwnKeyView, isDefault: boolean): ChatSourceRow => ({
    source: isDefault ? null : { kind: "key", keyId: key.id },
    name: keySourceName(key),
    key,
    isDefault,
    blocked: isDefault ? null : keyBlocked(key),
  });
  if (keys.active === "vex") return [vexRow(true), ...keys.keys.map((key) => keyRow(key, false))];
  const defaultKey = keys.keys.find((key) => key.id === keys.defaultId) ?? null;
  const others = keys.keys.filter((key) => key !== defaultKey).map((key) => keyRow(key, false));
  return [...(defaultKey === null ? [] : [keyRow(defaultKey, true)]), ...others, vexRow(false)];
}

/** The row a source names; the default row for `null`. */
export function sourceRow(rows: readonly ChatSourceRow[], source: ModelSource | null): ChatSourceRow | null {
  return rows.find((row) => sameModelSource(row.source, source)) ?? null;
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

/** What answers a turn the viewed source refuses before any charge, in order; `null` when nothing does. */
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

/** The mark a source row and the head show. */
export function SourceMark({ row }: { readonly row: ChatSourceRow }): JSX.Element {
  return row.key === null ? <ComposerModelGlyph provider="vexcloud" /> : <OwnKeyMark provider={row.key.provider} size={14} />;
}

/**
 * The switch's list: one radio per source, the viewed one checked; a source
 * that cannot be chosen is disabled and says why.
 */
export function SourceSwitchList({
  rows,
  view,
  onChoose,
}: {
  readonly rows: readonly ChatSourceRow[];
  readonly view: ModelSource | null;
  readonly onChoose: (source: ModelSource | null) => void;
}): JSX.Element {
  return (
    <div role="radiogroup" aria-label="Run this chat on" data-vex-model-sources className="vex-mpk__sources">
      <p className="vex-mpk__group">Run this chat on</p>
      {rows.map((row) => {
        const checked = sameModelSource(row.source, view);
        return (
          <button
            key={row.source === null ? "default" : row.source.kind === "vex" ? "vex" : row.source.keyId}
            type="button"
            role="radio"
            aria-checked={checked}
            disabled={row.blocked !== null}
            data-vex-model-source-option={row.key?.id ?? "vex"}
            onClick={() => onChoose(row.source)}
            className="vex-mpk__srcrow vex-mpk__grid"
          >
            <span className="vex-mpk__name">
              <SourceMark row={row} />
              <span>{row.name}</span>
              {row.key !== null ? (
                <span className="vex-mpk__cap">
                  {row.key.model} · {maskedKey(row.key)}
                </span>
              ) : null}
              {row.isDefault ? <Tag quiet>Default</Tag> : null}
              {row.blocked !== null ? <span className="vex-mpk__whynot">{row.blocked}</span> : null}
            </span>
            <span className="vex-mpk__own">{row.key === null ? "Vex" : "Your key"}</span>
          </button>
        );
      })}
    </div>
  );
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
