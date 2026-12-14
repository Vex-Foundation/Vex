/**
 * PAUSE ALL IN THE HEADER (owner decision, 2026-12-14; docs/design/
 * H3-DESKTOP.md sections 1.3 and 4.27): H3's PAUSE ALL cell, after the
 * network statement, made the Pause all switch of Settings > Spending.
 *
 *   running   PAUSE ALL, caps 12 at 600 like NEEDS YOU; a press pauses at
 *             once (pausing never needs re-auth)
 *   paused    PAUSED on the reversed ink plate, then RESUME: the header's
 *             warning register, so it cannot be missed. A press sends the
 *             resume, which main answers with `spend.reauth_required`, and
 *             "Confirm it's you" opens over the window
 *
 * The whole cell is one key, as the Needs you cell is: a control, so not a
 * drag region (window-chrome.css opts every button out). The cells around it
 * keep theirs. It reads the same live query as Settings (`useSpendLimits`),
 * which main's broadcast keeps current, so pausing in one window shows in
 * every window. While the limits cannot be read the key is held and says so
 * in its name: there is no revision to write against, and the guard asks for
 * every money action meanwhile anyway.
 *
 * The re-auth dialog is portalled to the document's body, so it is not drawn
 * inside the header's drag region.
 */

import { type JSX } from "react";
import { createPortal } from "react-dom";
import { useSpendLimits } from "../../lib/api/spend-limits.js";
import { notify } from "../../lib/notifications/index.js";
import { SpendReauthDialog } from "./SpendReauthDialog.js";
import {
  HEAD_PAUSE_LABEL,
  HEAD_PAUSE_WORD,
  HEAD_PAUSED_WORD,
  HEAD_RESUME_LABEL,
  HEAD_RESUME_WORD,
  HEAD_UNREADABLE_LABEL,
  SPENDING_CONFLICT,
} from "./spend-copy.js";
import { useSpendChange } from "./useSpendChange.js";

export function SpendPauseHeadCell(): JSX.Element {
  const query = useSpendLimits();
  const view = query.data?.ok === true ? query.data.data : null;
  const spend = useSpendChange();
  const paused = view?.paused ?? false;

  async function press(): Promise<void> {
    if (view === null) return;
    const outcome = await spend.send({ kind: "pause", paused: !view.paused }, view.revision);
    // The cell has no room for a sentence: a refusal is a toast.
    if (outcome.kind === "conflict" || outcome.kind === "refused") {
      notify({
        id: "spend.pause",
        severity: "warning",
        scope: { kind: "global" },
        source: "spend.limits",
        message: outcome.kind === "conflict" ? SPENDING_CONFLICT : outcome.message,
      });
    }
  }

  const label = view === null ? HEAD_UNREADABLE_LABEL : paused ? HEAD_RESUME_LABEL : HEAD_PAUSE_LABEL;
  return (
    <div data-vex-head-cell="pause" className="vex-shell-head__pause">
      <button
        type="button"
        className="vex-head-pause"
        data-vex-area="spend-pause-head"
        data-vex-spend-paused={view === null ? "unknown" : paused ? "true" : "false"}
        aria-label={label}
        aria-pressed={view === null ? undefined : paused}
        disabled={view === null || spend.pending || spend.reauth.open}
        onClick={() => {
          void press();
        }}
      >
        {paused ? (
          <>
            <span className="vex-head-pause__plate">{HEAD_PAUSED_WORD}</span>
            <span className="vex-head-pause__dot" aria-hidden="true">
              ·
            </span>
            <span className="vex-head-pause__word">{HEAD_RESUME_WORD}</span>
          </>
        ) : (
          <span className="vex-head-pause__word">{HEAD_PAUSE_WORD}</span>
        )}
      </button>
      {createPortal(<SpendReauthDialog model={spend.reauth} />, document.body)}
    </div>
  );
}
