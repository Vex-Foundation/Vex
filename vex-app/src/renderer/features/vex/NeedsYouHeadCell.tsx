/**
 * NEEDS YOU IN THE HEADER (docs/design/H3-DESKTOP.md section 6.2; the
 * owner's D2 plates, 2026-11-09): a cell of the header row over the chat,
 * after the chat's title and before the network statement. NEEDS YOU in
 * caps and its count. At zero it says the words alone, no figure (Phase B,
 * B2; VEX Cloud's SYSTEM.md part 5: "no zero counter anywhere"); its name
 * still says nothing waits.
 *
 * The whole cell is one key, and a press OPENS THE NEEDS YOU PAGE: it never
 * approves, rejects or decides anything, and it never opens a card's keys by
 * itself. The page lists every decision and each card there keeps its own
 * gate (section 4.3). The count is the console's own read (`useNeedsYou`,
 * the same model her column's Needs you list draws), so the two never
 * disagree: a count nobody verified is not a number, so while the first read
 * runs or after a failed read the cell says the words alone.
 *
 * ONE "NEEDS YOU" IN THE HEADER (owner decision, 2026-12-10). While a
 * decision waits, her circle key in the VEX cell reads "Needs you" on its
 * reversed plate (`VexHeadCell`), so where her circle stands (`circle`) this
 * cell drops its visible word and keeps its count alone: the header says
 * the words once. Its name still says them ("Needs you: 1"). When nothing
 * waits, or the count is not known, the word stays, as before.
 *
 * It stands in the agent shell and Studio. The Lighter desk keeps its
 * approved plate, which has no Needs you header control (section 4.8), and
 * under 1024 the console line carries Needs you and its Review (section
 * 1.10), so the cell leaves the row there (title-bar.css).
 */

import { useId, type JSX } from "react";
import { useUiStore } from "../../stores/uiStore.js";
import { useNeedsYou } from "./useVexPresence.js";
import { needsYouCountText } from "./VexConsole.js";

/** The cell's word, in sentence case: the sheet sets the caps. */
export const NEEDS_YOU_HEAD_WORD = "Needs you";

/** Its name at zero: the figure is gone from the eye, not from the ear. */
export const NEEDS_YOU_HEAD_NONE = "Needs you: nothing waits";

/** What the key does, said after its words. */
export const NEEDS_YOU_HEAD_HINT = "Opens the Needs you page.";

/** Open the Needs you page, at its first decision. Never decides one. */
export function openNeedsYouPage(): void {
  useUiStore.getState().setShellRoute({ kind: "needsYou", origin: null, approvalId: null });
}

export interface NeedsYouHeadCellProps {
  /**
   * Her circle key stands in this header (the VEX cell): while a decision
   * waits it reads "Needs you" on its plate, so this cell shows its count
   * without the word.
   */
  readonly circle?: boolean;
}

export function NeedsYouHeadCell({ circle = false }: NeedsYouHeadCellProps = {}): JSX.Element {
  const needsYou = useNeedsYou();
  const count = needsYouCountText(needsYou);
  const hintId = useId();
  const zero = count === "0";
  // A count stands exactly while her circle reads Needs you (both read the
  // console's verified count): then the plate says the words.
  const wordShown = !(circle && count !== null && !zero);
  const label = count === null ? NEEDS_YOU_HEAD_WORD : zero ? NEEDS_YOU_HEAD_NONE : `${NEEDS_YOU_HEAD_WORD}: ${count}`;
  return (
    <div data-vex-head-cell="needs" className="vex-shell-head__needs">
      <button
        type="button"
        className="vex-head-needs"
        data-vex-area="needs-you-head"
        data-state={needsYou.status}
        data-vex-needs-word={wordShown ? undefined : "plate"}
        aria-label={label}
        aria-describedby={hintId}
        onClick={openNeedsYouPage}
      >
        {wordShown ? (
          <span className="vex-head-needs__word" aria-hidden="true">
            {NEEDS_YOU_HEAD_WORD}
          </span>
        ) : null}
        {count === null || zero ? null : (
          <span className="vex-head-needs__count vex-num" aria-hidden="true">
            {count}
          </span>
        )}
      </button>
      <span id={hintId} hidden>
        {NEEDS_YOU_HEAD_HINT}
      </span>
    </div>
  );
}
