/**
 * THE NEEDS-YOU BAND (Phase B, B2; VEX Cloud's SYSTEM.md part 5 and
 * `shell/needs-band.tsx`): what waits on the person and is not on screen,
 * across the top of the chat's column under the header. Nothing waits,
 * nothing is drawn: it is the one shell element that appears and leaves, and
 * it never pushes the header.
 *
 *   section.vex-needs-band[aria-label="Needs you"]
 *     div.vex-needs-band__row
 *       span.vex-needs-band__item   what waits (bold 15) and where (14)
 *       span.vex-needs-band__state  its kind, and how many more wait (11 caps)
 *       button.vex-needs-band__go   Review: the ink key with an arrow
 *
 * WITH THE VEX PANEL (G4, the owner keeps D2's panel for now). Her panel's
 * console lists every decision, so the frame draws the band only while that
 * list is not in view (`needsYouBandShownOf`): from 1024 up, her panel
 * hidden (in a chat, or on a page where she starts closed), in the agent
 * shell or Studio (owner decision, 2026-12-10), and not on the Needs you
 * page itself. Under 1024 her console line keeps the job, and the Lighter
 * desk keeps its approved plate.
 *
 * THE MONEY RULE. It is never drawn in a chat that holds a waiting decision
 * (any item raised in the chat on screen), so it can never move a docked
 * card: it appears or leaves only over a chat with no card. Studio draws no
 * chat (`needsYouBandSessionOf` reads none there): its centre holds no card,
 * and the one page that holds cards, Needs you, never has the band, so a card
 * there never moves when a decision arrives. Review only navigates: it opens
 * the Needs you page at that decision (`{ kind: "needsYou", approvalId }`),
 * where the card keeps its own gate. Nothing here approves, rejects or
 * decides.
 */

import { useId, type JSX } from "react";
import { LineSvg } from "../../components/icons/line/LineSvg.js";
import { useUiStore, type RuntimeMode, type ShellRoute } from "../../stores/uiStore.js";
import { needsYouMetaText, type NeedsYouItem, type NeedsYouKind, type NeedsYouModel } from "./needs-you.js";
import { useNeedsYou } from "./useVexPresence.js";

/** The band's name, in sentence case. */
export const NEEDS_YOU_BAND_LABEL = "Needs you";

/** Its key's word. */
export const NEEDS_YOU_BAND_GO = "Review";

/** What each kind of wait is, in the band's state slot. */
export const NEEDS_YOU_BAND_STATE: Readonly<Record<NeedsYouKind, string>> = {
  approval: "Approval",
  recover: "Paused",
  contract: "Contract",
  form: "Form",
  withdrawal: "Withdrawal",
  question: "Question",
};

/** Where the person is, as the band reads it. */
export interface NeedsYouBandPlace {
  /** The chat on screen, or null (the welcome, no chat). */
  readonly activeSessionId: string | null;
}

/** What the frame knows when it asks whether the band may stand. */
export interface NeedsYouBandFrame {
  readonly runtimeMode: RuntimeMode;
  /** Under 1024: her console line keeps the job. */
  readonly narrow: boolean;
  /** Her panel (her console, which lists every decision) is shown. */
  readonly vexShown: boolean;
  /** The page on screen, `none` for the chat or Studio's centre. */
  readonly routeKind: ShellRoute["kind"];
}

/**
 * Whether the frame may draw the band: from 1024 up, in the agent shell or
 * Studio, while her panel is hidden, and never on the Needs you page. Pure.
 */
export function needsYouBandShownOf(frame: NeedsYouBandFrame): boolean {
  const mode = frame.runtimeMode === "agent" || frame.runtimeMode === "studio";
  return mode && !frame.narrow && !frame.vexShown && frame.routeKind !== "needsYou";
}

/**
 * The chat on screen, as the band reads it: the agent shell's open chat;
 * none in Studio, whose centre draws no chat (the agent's last chat is kept
 * for the way back, not shown). Pure.
 */
export function needsYouBandSessionOf(runtimeMode: RuntimeMode, activeSessionId: string | null): string | null {
  return runtimeMode === "studio" ? null : activeSessionId;
}

/**
 * What the band lists, or nothing: nothing while the count is unverified or
 * zero, and nothing at all while the chat on screen holds any of them (its
 * card asks there, and the band must never move it). Pure.
 */
export function needsYouBandItems(model: Pick<NeedsYouModel, "status" | "items">, place: NeedsYouBandPlace): readonly NeedsYouItem[] {
  if (model.status !== "ready" || model.items.length === 0) return [];
  if (place.activeSessionId !== null && model.items.some((item) => item.sessionId === place.activeSessionId)) {
    return [];
  }
  return model.items;
}

/** The state slot: the first item's kind, and how many more wait. */
export function needsYouBandStateText(items: readonly NeedsYouItem[]): string {
  const first = items[0];
  if (first === undefined) return "";
  const more = items.length - 1;
  const kind = NEEDS_YOU_BAND_STATE[first.kind];
  return more > 0 ? `${kind} · ${String(more)} more` : kind;
}

/** Review: the Needs you page, at the item's own card where it has one. Never decides. */
export function openNeedsYouBandItem(item: NeedsYouItem): void {
  useUiStore.getState().setShellRoute({ kind: "needsYou", origin: null, approvalId: item.approvalId });
}

/** A right arrow on the line icons' 16 grid. */
function ArrowGlyph(): JSX.Element {
  return (
    <LineSvg size={16}>
      <path d="M2.5 8h11M9 3.5 13.5 8 9 12.5" />
    </LineSvg>
  );
}

export interface NeedsYouBandProps {
  /** The frame's conditions hold (`needsYouBandShownOf`). */
  readonly shown: boolean;
  /** The chat on screen, or null. */
  readonly activeSessionId: string | null;
}

export function NeedsYouBand({ shown, activeSessionId }: NeedsYouBandProps): JSX.Element | null {
  const model = useNeedsYou();
  const titleId = useId();
  const goId = useId();
  if (!shown) return null;
  const items = needsYouBandItems(model, { activeSessionId });
  const first = items[0];
  if (first === undefined) return null;
  return (
    <section className="vex-needs-band" data-vex-area="needs-you-band" aria-label={NEEDS_YOU_BAND_LABEL}>
      <div className="vex-needs-band__row">
        <span className="vex-needs-band__item">
          <b id={titleId}>{first.title}</b>
          <span>{needsYouMetaText(first)}</span>
        </span>
        <span className="vex-needs-band__state">{needsYouBandStateText(items)}</span>
        <button
          type="button"
          id={goId}
          className="vex-needs-band__go"
          data-vex-area="needs-you-band-go"
          aria-labelledby={`${goId} ${titleId}`}
          onClick={() => openNeedsYouBandItem(first)}
        >
          <span>{NEEDS_YOU_BAND_GO}</span>
          <ArrowGlyph />
        </button>
      </div>
    </section>
  );
}
