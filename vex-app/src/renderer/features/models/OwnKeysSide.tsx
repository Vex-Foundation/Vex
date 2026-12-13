/**
 * Settings > Models, the Own key side (VEX Cloud's keys view in Desktop's
 * kit): YOUR API KEYS as one ruled list, Add key at its foot, and Fallback.
 * Nothing here is boxed: each section is its label and lead on the page
 * ground over its rows (H3-DESKTOP.md section 4.20).
 *
 * ```
 * section "Your API keys"   the label, its lead as muted text, then one row per key:
 *   mark, provider name, DEFAULT tag (the default only)
 *   mono meta: model · ••••tail
 *   reason (a key that is not verified)
 *   at the right: the state word with its square, then the row's ⋯ menu:
 *   Make default (verified, not default), Check again, Remove (asks first)
 * + Add key                 a bare key at the list's foot; opens the form in place
 * Use my keys for chats     only while chats run on Vex Inference
 * section "Fallback"        one row with the switch, off by default
 * ```
 *
 * Every change answers with the whole list; the page never holds a key.
 */

import { useState, type JSX } from "react";
import type { Result } from "@shared/ipc/result.js";
import type { OwnKeyProviderId, OwnKeyView, OwnKeysState } from "@shared/schemas/own-model-keys.js";
import { LineMore, LinePlus } from "../../components/icons/line/index.js";
import { Button } from "../../components/ui/button.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog.js";
import { Menu, type MenuEntry } from "../../components/ui/menu.js";
import { Tag } from "../../components/ui/stamp.js";
import { StatusMark, type StatusFamily } from "../appShell/screens/agent-scan/StatusMark.js";
import { runOwnKeyAction, useApplyOwnKeysState, useOwnKeys, type OwnKeyAction } from "../../lib/api/own-keys.js";
import { AddKeyForm } from "./AddKeyForm.js";
import { FallbackRow } from "./FallbackRow.js";
import { OwnKeyMark } from "./OwnKeyMark.js";
import { canUseOwnKeys, failureReason, keyName, maskedKey, statusWord } from "./own-key-view.js";

/** A key's state as a status word's drawing: Verified solid, Check failed the cross, Not checked the empty frame. */
const KEY_STATUS_FAMILY: Readonly<Record<OwnKeyView["status"], StatusFamily>> = {
  verified: "filled",
  failed: "failed",
  unchecked: "unknown",
};

function KeyRow({
  keyView,
  busy,
  onAction,
  onRemove,
}: {
  readonly keyView: OwnKeyView;
  readonly busy: boolean;
  readonly onAction: (action: OwnKeyAction) => void;
  readonly onRemove: (key: OwnKeyView) => void;
}): JSX.Element {
  const [menuOpen, setMenuOpen] = useState(false);
  const name = keyName(keyView);
  const reason = failureReason(keyView);
  const items: MenuEntry[] = [
    ...(keyView.isDefault || keyView.status !== "verified"
      ? []
      : [{ id: "makeDefault", label: "Make default" }]),
    { id: "check", label: "Check again" },
    { type: "separator", id: "sep" },
    { id: "remove", label: "Remove", danger: true },
  ];
  const select = (id: string): void => {
    setMenuOpen(false);
    if (id === "makeDefault") onAction({ kind: "makeDefault", id: keyView.id });
    else if (id === "check") onAction({ kind: "check", id: keyView.id });
    else if (id === "remove") onRemove(keyView);
  };
  return (
    <li className="vex-mdl-row" data-vex-models-key={keyView.id} data-vex-models-key-status={keyView.status}>
      <div className="vex-mdl-row__main">
        <span className="vex-mdl-row__name">
          <OwnKeyMark provider={keyView.provider} size={18} />
          <span>{name}</span>
          {keyView.isDefault ? (
            <Tag className="vex-mdl-tag" data-vex-models-default="">
              Default
            </Tag>
          ) : null}
        </span>
        <span className="vex-mdl-row__meta font-mono vex-num" data-vex-models-key-meta="">
          {keyView.model} · {maskedKey(keyView)}
        </span>
        {reason === null ? null : (
          <span className="vex-mdl-row__reason" role="status">
            {reason}
          </span>
        )}
      </div>
      <div className="vex-mdl-row__side">
        <span
          className="vex-mdl-row__state"
          {...(keyView.status === "verified" ? { "data-vex-models-verified": "" } : { "data-vex-models-unverified": "" })}
        >
          <StatusMark status={KEY_STATUS_FAMILY[keyView.status]} word={statusWord(keyView)} />
        </span>
        <Menu
          open={menuOpen}
          portal
          align="end"
          items={items}
          onSelect={select}
          onClose={() => setMenuOpen(false)}
          anchor={
            <button
              type="button"
              className="vex-mdl-row__more"
              aria-label={`Actions for ${name}, ${keyView.model}`}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              disabled={busy}
              data-vex-models-key-menu=""
              onClick={() => setMenuOpen((open) => !open)}
            >
              <LineMore size={14} />
            </button>
          }
        />
      </div>
    </li>
  );
}

function RemoveDialog({
  keyView,
  busy,
  onCancel,
  onConfirm,
}: {
  readonly keyView: OwnKeyView | null;
  readonly busy: boolean;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}): JSX.Element {
  return (
    <Dialog open={keyView !== null} onOpenChange={(open) => (open ? undefined : onCancel())}>
      <DialogContent className="max-w-md" data-vex-models-remove-dialog="">
        <DialogHeader>
          <DialogTitle>Remove this key?</DialogTitle>
          <DialogDescription>
            {keyView === null
              ? ""
              : `Your ${keyName(keyView)} key for ${keyView.model} is erased from Vex. It stays valid at the provider until you revoke it there.`}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" variant="quiet" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
          <Button type="button" variant="ink" onClick={onConfirm} disabled={busy} data-vex-models-remove-confirm="">
            {busy ? "Removing…" : "Remove"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function OwnKeysSide({
  addKey = null,
}: {
  /** Opens Add key on this provider at once (the picker's Connect). */
  readonly addKey?: OwnKeyProviderId | null;
} = {}): JSX.Element {
  const query = useOwnKeys();
  const applyState = useApplyOwnKeysState();
  const [adding, setAdding] = useState(addKey !== null);
  // The provider Add key opens on: the one Connect named, the first time only.
  const [preset, setPreset] = useState<OwnKeyProviderId | null>(addKey);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [removing, setRemoving] = useState<OwnKeyView | null>(null);

  const run = async (action: OwnKeyAction): Promise<Result<OwnKeysState>> => {
    setBusy(true);
    setMessage(null);
    try {
      const result = await runOwnKeyAction(action);
      if (result.ok) applyState(result.data);
      else setMessage(result.error.message);
      return result;
    } finally {
      setBusy(false);
    }
  };

  if (query.isLoading) {
    return (
      <div className="vex-mdl-keys" data-vex-models-keys="" data-vex-models-keys-state="loading">
        <p className="vex-mdl-help">Reading your keys…</p>
      </div>
    );
  }
  if (query.data === undefined || !query.data.ok) {
    return (
      <div className="vex-mdl-keys" data-vex-models-keys="" data-vex-models-keys-state="unreadable">
        <p className="vex-mdl-error" role="alert">
          {query.data?.ok === false ? query.data.error.message : "Your keys could not be read."}
        </p>
        <Button type="button" variant="quiet" size="sm" onClick={() => void query.refetch()}>
          Try again
        </Button>
      </div>
    );
  }
  const state = query.data.data;

  return (
    <div className="vex-mdl-keys" data-vex-models-keys="" data-vex-models-keys-state="ready">
      <section className="vex-mdl-sec" aria-labelledby="vex-mdl-keys-title">
        <h3 id="vex-mdl-keys-title" className="vex-mdl-sec__title">
          Your API keys
        </h3>
        <p className="vex-mdl-sec__lead">
          With a verified key, chats run on your own provider account. The default key is used first.
        </p>
        {state.keys.length === 0 ? (
          adding ? null : (
            <p className="vex-mdl-empty" data-vex-models-keys-empty="">
              No keys yet. Add one to run chats on your own provider account.
            </p>
          )
        ) : (
          <ul className="vex-mdl-list" aria-label="Your API keys">
            {state.keys.map((key) => (
              <KeyRow
                key={key.id}
                keyView={key}
                busy={busy}
                onAction={(action) => void run(action)}
                onRemove={setRemoving}
              />
            ))}
          </ul>
        )}
        {adding ? (
          <AddKeyForm
            {...(preset !== null && { initialProvider: preset })}
            onAdded={(next) => {
              applyState(next);
              setAdding(false);
              setPreset(null);
            }}
            onCancel={() => {
              setAdding(false);
              setPreset(null);
            }}
          />
        ) : (
          <div className="vex-mdl-sec__foot">
            <Button
              type="button"
              variant="bare"
              size="sm"
              className="vex-mdl-add-key"
              onClick={() => setAdding(true)}
              disabled={busy}
              data-vex-models-add=""
            >
              <LinePlus size={14} />
              Add key
            </Button>
          </div>
        )}
        {message === null ? null : (
          <p className="vex-mdl-error" role="alert" data-vex-models-keys-error="">
            {message}
          </p>
        )}
      </section>

      {canUseOwnKeys(state) ? (
        <section className="vex-mdl-use" data-vex-models-use-own="">
          <p className="vex-mdl-help">
            Chats run on Vex Inference now. Your default key is verified and ready.
          </p>
          <Button
            type="button"
            size="sm"
            variant={adding ? "quiet" : "primary"}
            disabled={busy}
            onClick={() => void run({ kind: "use" })}
          >
            Use my keys for chats
          </Button>
        </section>
      ) : null}

      {state.keys.length === 0 ? null : (
        <FallbackRow state={state} busy={busy} onToggle={(on) => void run({ kind: "fallback", on })} />
      )}

      <RemoveDialog
        keyView={removing}
        busy={busy}
        onCancel={() => setRemoving(null)}
        onConfirm={() => {
          const target = removing;
          if (target === null) return;
          void run({ kind: "remove", id: target.id }).then(() => setRemoving(null));
        }}
      />
    </div>
  );
}
