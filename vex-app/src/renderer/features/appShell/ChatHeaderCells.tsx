/**
 * THE CHAT'S HEADER CELLS (docs/design/H3-DESKTOP.md sections 1.3, 4.2 and
 * 4.7; Appendix A.1): the cells of the header row over the chat column that
 * follow its title cell. In H3's row at 1440 they are, after the title (680,
 * 398):
 *
 *   network   1078, 240   MAINNET, the REAL FUNDS mark and a chevron: a
 *                         network menu
 *   pause     1318, 122   PAUSE ALL
 *
 * and desktop puts, in their place:
 *
 *   [data-vex-head-cell="funds"]
 *       MAINNET and the REAL FUNDS mark, with NO chevron: a statement, never a
 *       menu. Desktop is mainnet only ("Nothing here is a sandbox or
 *       testnet", `src/vex-agent/studio/instructions/shared-usage.ts`), so
 *       there is nothing to choose and a static stamp is true. The mark is
 *       the money card's stamp without its fill (section 2.2: "In the header
 *       the same glyph and words stand without the fill"): the hatch glyph,
 *       three strokes drawn by the sheet rather than shipped as art, and the
 *       words in caps. MAINNET is sans 14, REAL FUNDS 12 (section 2.3).
 *       From 1024 to 1279 the cell keeps MAINNET and the hatch, and "Real
 *       funds" stays for assistive tech only; under 1024, where her circle
 *       drops its word, the words stand again (console.css). It never
 *       shortens to MAIN, which read like the "Main wallet" label.
 *   [data-vex-head-cell="pause"]
 *       PAUSE ALL (owner decision, 2026-12-14; section 4.27). It was left
 *       out while desktop had no global pause (per-run pause and stop, and
 *       Lock Vex, which stops signing, not workers). Spending limits for
 *       Full access gave it one: Pause all, which makes every money action
 *       ask first. The cell is that switch (`SpendPauseHeadCell`): PAUSE ALL
 *       while Vex runs, and PAUSED · RESUME in the warning register while
 *       paused. Pausing is instant; resuming asks "Confirm it's you".
 *   [data-vex-head-cell="caption-reserve"]
 *       The reserve for the Windows and Linux caption buttons, after the
 *       pause cell: as wide as `--overlay-w` (0 on macOS and on a native
 *       frame), a drag region with nothing in it, hidden from assistive
 *       tech.
 *
 * The title cell itself, the chat's title with its kind and access under it
 * ("Agent · Restricted", "Mission · Full access"), stays where the approvals
 * sync is mounted (`RunningHead.tsx`, which reads the session); its H3 type,
 * the title over the caps kind line, 24 in from the cell's edge, is drawn by
 * the chat's sheet (console.css) on that markup.
 *
 * The network statement and the reserve are window drag regions
 * (`.vex-drag`) and hold no control. The pause cell is one key, so it is not
 * one (window-chrome.css opts every button out); the cells either side keep
 * the window's drag. Rules and type live in console.css, the chat's chrome
 * sheet.
 */

import type { JSX } from "react";
import { SpendPauseHeadCell } from "../spend/SpendPauseHeadCell.js";

/** The network statement's two words, in sentence case: the sheet sets the caps. */
export const CHAT_HEAD_NETWORK_WORD = "Mainnet";
export const CHAT_HEAD_FUNDS_WORD = "Real funds";

export function ChatHeaderCells(): JSX.Element {
  return (
    <>
      <div
        data-vex-head-cell="funds"
        className="vex-shell-head__funds vex-chat-funds vex-drag"
      >
        <span className="vex-chat-funds__net">{CHAT_HEAD_NETWORK_WORD}</span>
        {/* The hatch glyph is the sheet's `::before`: decoration, no text.
          * From 1024 to 1279 the words go to assistive tech only and the
          * hatch stays; under 1024 they stand again. */}
        <span className="vex-chat-funds__mark" data-vex-real-funds-mark="">
          <span className="vex-chat-funds__words">{CHAT_HEAD_FUNDS_WORD}</span>
        </span>
      </div>
      <SpendPauseHeadCell />
      <div
        aria-hidden
        data-vex-head-cell="caption-reserve"
        className="vex-shell-head__reserve vex-drag"
      />
    </>
  );
}
