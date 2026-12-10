/**
 * THE VEX CELL, HER CIRCLE KEY (docs/design/H3-DESKTOP.md section 6.2; Phase
 * B, B2; VEX Cloud's SYSTEM.md part 3): the header's cell over Vex's panel
 * at the right edge. The whole cell is one key: her face in a 46px circle
 * (`KimmCircle`) and one state word in caps, which shows or hides her panel:
 *
 *   [data-vex-head-cell="vex-key"] (ShellHeader's slot)
 *     div.vex-head-vex[data-vex-area="vex-head-cell"]
 *       button.vex-head-vex__key[data-vex-area="vex-key"]
 *         span.vex-kimm-circle      her face, her mood from Vex's state
 *         span.vex-head-vex__mood   her short word ("Ready", "Thinking",
 *                                   "Working", "Waiting", "Done", "Error")
 *
 * It replaced the word VEX and the 44 panel-glyph key. Her full state still
 * stands in her panel's state row (`VexStateRow`). The Lighter desk keeps
 * H3's key (its approved plate).
 *
 * ONE CONTROL, NAMED FOR WHAT IT DOES (VEX Cloud's EC-01, as the Vex key
 * was): "Hide Vex" while she shows, "Show Vex" while she is hidden, the name
 * following the state, `aria-controls` naming her panel (her band under
 * 1024), no `aria-expanded` or `aria-pressed`. The tooltip and
 * `aria-keyshortcuts` carry the chord (Ctrl+Shift+B, Cmd+Shift+B on a Mac);
 * her full state word describes the key, so a screen reader hears it where
 * the eye reads the short word. Every press is said once, politely, "Vex
 * shown." or "Vex hidden." (EC-24), by the announcer beside the key. Open,
 * the key wears the chosen fill and her ring turns ink (kimm.css,
 * title-bar.css).
 *
 * The cell always stands, whatever she shows: hidden, the panel keeps its
 * room, and the cell keeps her circle, so she can come back. It also holds
 * the two announcers the Vex key held (her state word, her shown or hidden
 * press), so they speak wherever she is.
 *
 * HER LIVE FRAME (Phase B, B4): in an unlocked window's shell her circle
 * mirrors her live figure while it is live and seen (`KimmCircle`), her
 * chip standing wherever it is not.
 *
 * NEEDS YOU. While the console counts one or more decisions anywhere, her
 * ring turns ink and her word reads "Needs you", reversed on the ink plate,
 * so it cannot be missed in the header. The count stays in the NEEDS YOU
 * cell (it moves here only with B5), which then shows its count without the
 * word, so the header says "Needs you" once (owner, 2026-12-10). A press
 * still only shows or hides her panel: it never decides anything.
 *
 * UNDER 1024 her circle stands alone (owner decision, 2026-12-10): the sheet
 * hides her word and the reversed plate, so the funds cell says REAL FUNDS
 * again, and the key keeps its name; while a decision waits the ink ring
 * and the key's description ("Needs you", after her state word) carry it,
 * and the console line keeps NEEDS YOU and its count.
 *
 * UNDER 1024 (section 1.10) the key opens and closes her band. While the
 * band rests (`held`: a turn, a waiting card, the composer in use) the key
 * says why instead of acting: the reason joins its description and its
 * tooltip, and a press changes nothing but says the reason once, politely.
 */

import { useId, type JSX } from "react";
import { KimmCircle } from "../../components/vex/kimm/KimmCircle.js";
import { useUiStore } from "../../stores/uiStore.js";
import { Tooltip } from "../../components/ui/tooltip.js";
import { studioPlatform, type StudioPlatform } from "../appShell/studio/keybindings-labels.js";
import { useKimmShellMood } from "./useKimmShellMood.js";
import { useVexPresence } from "./useVexPresence.js";
import { pressVexToggle, useVexClosing } from "./vex-hide.js";
import { VexSectionAnnouncer } from "./VexSectionAnnouncer.js";
import { announceVexHeld, VEX_SECTION_ID } from "./vex-section-a11y.js";
import { vexShortWordOf } from "./vex-state.js";
import { VexStateAnnouncer } from "./VexStateAnnouncer.js";
import { vexToggleAriaShortcut, vexToggleName, vexToggleTooltipLabel } from "./vex-toggle-shortcut.js";

/** Her word while a decision waits, in sentence case: the sheet sets the caps. */
export const VEX_HEAD_NEEDS_WORD = "Needs you";

export interface VexHeadCellProps {
  /** She shows, as the frame solved it. */
  readonly open: boolean;
  /** Hide or show her: the frame's write of the stored choice. */
  readonly onToggle: () => void;
  /** Her band rests under 1024: why, in words; the key then acts on nothing. */
  readonly held?: string | null;
  /** The platform whose chord and spelling apply; this window's by default. */
  readonly platform?: StudioPlatform;
  /** What the key shows and hides (`aria-controls`): her column, or her band under 1024. */
  readonly controls?: string;
}

export function VexHeadCell({
  open,
  onToggle,
  held = null,
  platform = studioPlatform,
  controls = VEX_SECTION_ID,
}: VexHeadCellProps): JSX.Element {
  const presence = useVexPresence();
  const mood = useKimmShellMood(presence.state);
  // Her circle mirrors her live figure only in the shell of an unlocked
  // window (Phase B, B4); while the lock screen stands it keeps her chip.
  const unlocked = useUiStore((s) => s.currentView === "appShell");
  const closing = useVexClosing();
  // The words change at the press (section 3.3): while a close is asked the
  // key already reads Show Vex.
  const shown = open && !closing;
  const name = vexToggleName(shown);
  // A decision waits anywhere (the console's own count, the one the NEEDS
  // YOU cell shows): her ring turns ink and her word is "Needs you" on the
  // ink plate. No count here while that cell stands: two counts in one
  // header would disagree in timing. A count nobody verified is not a wait.
  const needs = (presence.needsYou.count ?? 0) > 0;
  const stateId = useId();
  const needsId = useId();
  const reasonId = useId();
  // Her state word, then "Needs you" while a decision waits (the plate's
  // words, so the circle carries the state where the plate is not drawn,
  // under 1024), then the band's hold reason.
  const describedBy = [stateId, needs ? needsId : null, held === null ? null : reasonId]
    .filter((id) => id !== null)
    .join(" ");
  return (
    <div
      className="vex-head-vex"
      data-vex-area="vex-head-cell"
      data-vex-shown={shown ? "true" : "false"}
      data-vex-state={presence.state}
      data-vex-needs={needs ? "" : undefined}
    >
      <Tooltip label={held ?? vexToggleTooltipLabel(shown, platform)} side="bottom">
        <button
          type="button"
          className="vex-head-vex__key"
          data-vex-area="vex-key"
          data-vex-key-open={shown ? "true" : "false"}
          aria-label={name}
          data-vex-needs={needs ? "" : undefined}
          aria-controls={controls}
          aria-describedby={describedBy}
          aria-keyshortcuts={vexToggleAriaShortcut(platform)}
          aria-disabled={held === null ? undefined : true}
          data-vex-key-held={held === null ? undefined : ""}
          onClick={() => {
            if (held !== null) {
              announceVexHeld(held);
              return;
            }
            pressVexToggle(open, onToggle);
          }}
        >
          <KimmCircle mood={mood} needs={needs} live={unlocked} />
          <span className="vex-head-vex__mood" aria-hidden="true">
            <span className="vex-head-vex__word">{needs ? VEX_HEAD_NEEDS_WORD : vexShortWordOf(presence.state, presence.word)}</span>
          </span>
        </button>
      </Tooltip>
      <span id={stateId} hidden>
        {presence.word}
      </span>
      {needs ? (
        <span id={needsId} hidden>
          {VEX_HEAD_NEEDS_WORD}
        </span>
      ) : null}
      {held === null ? null : (
        <span id={reasonId} hidden>
          {held}
        </span>
      )}
      <VexStateAnnouncer state={presence.state} word={presence.word} live={presence.live} />
      <VexSectionAnnouncer />
    </div>
  );
}
