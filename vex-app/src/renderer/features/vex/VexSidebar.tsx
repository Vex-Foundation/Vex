/**
 * THE VEX SIDEBAR: Vex's own panel, docked at the chat's top right
 * (docs/design/H3-DESKTOP.md section 6, D2, the owner's decisions of
 * 2026-11-09 and 2026-11-10; the right-hand column on the Lighter desk). In
 * the agent shell and Studio it is D2's panel, a fixed 280 under the
 * header's VEX cell, as tall as what it holds (`VexColumnBody`):
 *
 *   aside#vex-section[data-vex-area="vex-sidebar"][data-vex-vex-open][data-vex-seat]
 *     body          Kimm's portrait card, the state row and its timer, THIS
 *                   CHAT, Needs you and its list, the missions row, a page's
 *                   own block (the Board's Ask Vex), Open activity, her bars;
 *                   under the panel, the chat's own ground
 *
 * HIDING VEX REMOVES THE PANEL (section 6.4). In a chat its room stays (the
 * frame's solve, never her choice) while the aside is empty and draws
 * nothing (`plate` false), so the chat's ground shows, its reading column
 * keeps its width and a waiting money card never moves (section 3.6); the
 * header's VEX cell keeps the key that brings her back. The aside is
 * `#vex-section`, which every toggle names in `aria-controls`. Focus inside
 * the body when it hides goes to that key (section 3.4). On a table page
 * hiding folds her to the page's strip (`VexConsoleStrip`, section 1.9),
 * the page taking the room.
 *
 * ON THE LIGHTER DESK (the owner-approved desk plate, H3-DESKTOP.md section
 * 4.9; plan row S8-11), unchanged by D2, the column is the desk chat, at the
 * desk's right: the console's top block (Needs you, the missions row; one
 * quiet "All clear · No mission running" row while nothing waits and no
 * mission runs), her section as a box over it (216 open, 132 under a 1024
 * window; closed it folds away to nothing, with no strip and no corner key,
 * the header's one-line Vex key being the one Show/Hide: owner decision,
 * 2026-12-13; `VexPortraitPlate`), the desk chat under the block, and its
 * composer in the bottom row. The column stands whatever she shows; her
 * choice is the desk's own (`vexOpenLighter`) and opens or folds her section
 * alone.
 *
 * Under 1024 (section 1.10; VEX Cloud's 768 to 1023 layout) there is no
 * column: the aside is the console line, one 48 row under the header across
 * the chat (`VexConsoleStrip` with its state key), and her section is the
 * band, a box laid over the chat's top under it (`KimmSection` with `band`),
 * opened and closed by the person's own session choice and resting while a
 * turn runs, a card waits or the composer is in use (`band-hold.ts`).
 *
 * A CLOSED COLUMN is zero width: the frame gives it a 0px track and the
 * aside renders its body only while open, so nothing in a closed column
 * takes focus, runs a query or paints her.
 *
 * A HIDE LANDS AT THE PRESS (`vex-hide.ts`): the open column takes a
 * toggle's hide only to hand focus on, and the write lands at once. Where
 * the body goes, focus that was inside it moves to the header's Vex key, the
 * control that brings her back (section 3.4); on the desk, where her section
 * only folds (`stays`), focus stays on the key that was pressed.
 *
 * THE INSPECT VIEW takes over the body for one tool call (a Back key returns):
 * the body is hidden, never unmounted, so her card and the page slot keep
 * their state. A payload from another session never renders, and switching
 * the session closes the view.
 *
 * Paint and layout only: every state, word and count comes from
 * `useVexPresence` (no invented text), the Needs you list never decides an
 * approval (Review opens the card), and the store setters are the existing
 * ones.
 */

import { useEffect, useLayoutEffect, useRef, useState, type JSX, type RefObject } from "react";
import { LineBack } from "../../components/icons/line/index.js";
import { cn } from "../../lib/utils.js";
import { usePendingApprovals } from "../../lib/api/approvals.js";
import { useLighterAnalysisStore } from "../../stores/lighterAnalysisStore.js";
import { useUiStore, vexPageClass } from "../../stores/uiStore.js";
import { BookInspectPanel } from "../appShell/book/inspect/BookInspectPanel.js";
import { useToolInspectStore } from "../appShell/book/inspect/inspect-store.js";
import { LighterChatRail } from "../appShell/lighterTrading/LighterChatRail.js";
import { TranscriptViewInsetContext } from "../appShell/SessionTranscript/transcriptViewInset.js";
import { useAllMissions, useVexPresence } from "./useVexPresence.js";
import { consoleQuietOf, VexConsoleQuiet, VexConsoleTop } from "./VexConsole.js";
import { VexColumnBody } from "./VexColumn.js";
import { VexConsoleStrip, type VexConsoleLineBand } from "./VexConsoleStrip.js";
import { KIMM_SHORTCUT, VexPortraitPlate } from "./VexPortraitPlate.js";
import { KimmSection } from "../../components/vex/kimm/KimmSection.js";
import { useKimmShellMood } from "./useKimmShellMood.js";
import { TAGLINES, taglineMomentOf } from "./TaglineCell.js";
import { registerVexCloser } from "./vex-hide.js";
import { announceVexSection, VEX_SECTION_ID } from "./vex-section-a11y.js";
import { setVexSidebarSlot } from "./vex-sidebar-slot.js";

/**
 * The Needs you opener lives in `needs-you-open.ts`, where the console, the
 * page strip and the desk's list all read it; re-exported here for the
 * importers that knew it from this module.
 */
export { openNeedsYouItem } from "./needs-you-open.js";

export interface VexSidebarProps {
  /** Whether the column is open; the frame solved it (0px track when closed). */
  readonly open: boolean;
  /**
   * Where the frame seats her: her own column, or under 1024 the band under
   * the header, over the chat (docs/design/H3-DESKTOP.md section 1.10), where
   * the same parts lie in one row (vex-sidebar.css).
   */
  readonly seat?: "column" | "band";
  /**
   * Hide her: the frame's write of the page class's stored choice. The
   * column draws no hide key of its own any more (the header's Vex key and
   * the shortcut hide her); her section's corner key presses this (S4).
   */
  readonly onHide: () => void;
  /**
   * She shows: the page class's stored choice where the column stands
   * whatever it says (a chat). Hidden, D2's column shows its ground and rule
   * only; on the desk her section folds to its strip. Defaults to shown.
   */
  readonly plate?: boolean;
  /**
   * Hiding her leaves what holds focus standing (the desk, where only her
   * section folds): focus stays where it is rather than going to the key.
   */
  readonly stays?: boolean;
  /**
   * Under 1024 (`seat` "band"): her band as the frame solved it, the console
   * line's key, and the band's own close (its foot row).
   */
  readonly band?: VexConsoleLineBand & { readonly onClose: () => void };
}

/**
 * Where focus goes when the column it was in goes: the control that brings
 * her back. The header's Vex key (docs/design/H3-DESKTOP.md section 3.4), or
 * on the Lighter desk the title row's token chip.
 */
function vexToggleControl(): HTMLElement | null {
  return document.querySelector<HTMLElement>("[data-vex-area='vex-key']");
}

/** Move focus out of the column to the Vex key, when focus is in the column. */
function handFocusOut(aside: HTMLElement | null): void {
  if (aside === null || !aside.contains(document.activeElement)) return;
  vexToggleControl()?.focus({ preventScroll: true });
}

export function VexSidebar({
  open,
  onHide,
  seat = "column",
  plate = true,
  stays = false,
  band,
}: VexSidebarProps): JSX.Element {
  const runtimeMode = useUiStore((s) => s.runtimeMode);
  const theme = useUiStore((s) => s.theme);
  const environment = useLighterAnalysisStore((s) => s.desk.environment);
  const lighter = runtimeMode === "lighter";
  // THE PAGE STRIP (docs/design/H3-DESKTOP.md section 1.9): on a table page
  // her column closed is the frame's strip (`computeH3ShellColumns` seats her
  // there exactly when a table page has her hidden, and the frame then gives
  // her no track), so the closed aside draws the console's one line instead
  // of nothing. The frame stands it over the page (vex-sidebar.css).
  const tablePage = useUiStore((s) => vexPageClass(s) === "pages");
  const strip = !open && !lighter && tablePage;
  const asideRef = useRef<HTMLElement | null>(null);

  // A hide the user asked for: her section's own wipe is the close, so the
  // open column only hands focus on and declines, and the write lands now.
  useEffect(() => {
    if (!open) return undefined;
    return registerVexCloser({
      close: () => {
        if (!stays) handFocusOut(asideRef.current);
        return false;
      },
      keep: () => undefined,
    });
  }, [open, stays]);

  return (
    <aside
      ref={asideRef}
      // D2's column is what every toggle shows and hides (`aria-controls`);
      // under 1024 her band carries the id, on the desk her section.
      id={!lighter && seat === "column" && !strip ? VEX_SECTION_ID : undefined}
      aria-label="Vex"
      data-vex-area="vex-sidebar"
      data-vex-vex-open={open ? "true" : "false"}
      data-vex-vs-mode={runtimeMode}
      data-vex-seat={strip ? "strip" : seat}
      data-vex-shown={open && plate ? "true" : "false"}
      // On the desk the column carries the Lighter role scope, as the desk
      // chat's frame always has (lighter-tokens.css).
      data-lighter-theme={lighter ? theme : undefined}
      data-lighter-environment={lighter ? environment : undefined}
      className={cn("vex-vs", lighter && "lit-chat-frame")}
    >
      {strip ? <VexConsoleStrip /> : null}
      {seat === "band" && band !== undefined && !lighter ? (
        <>
          <VexConsoleStrip band={band} />
          <VexBand open={band.open} onClose={band.onClose} />
        </>
      ) : open && (lighter || plate) ? (
        <VexSidebarContent plate={plate} onHide={onHide} />
      ) : null}
    </aside>
  );
}

/**
 * Her band under 1024 (section 1.10): her section in its band seat, her mood
 * from Vex's state, and on its foot row the moment's words (the tagline the
 * stages before the shell say).
 */
function VexBand({ open, onClose }: { readonly open: boolean; readonly onClose: () => void }): JSX.Element {
  const runtimeMode = useUiStore((s) => s.runtimeMode);
  const activeSessionId = useUiStore((s) => s.activeSessionId);
  const pageOpen = useUiStore((s) => s.shellRoute.kind !== "none");
  const { state } = useVexPresence();
  const mood = useKimmShellMood(state);
  const line = TAGLINES[taglineMomentOf({ runtimeMode, activeSessionId, pageOpen, state })];
  return (
    <KimmSection
      mood={mood}
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          onClose();
          announceVexSection(false);
        }
      }}
      shortcut={KIMM_SHORTCUT}
      band={{ line }}
      id={VEX_SECTION_ID}
    />
  );
}

function VexSidebarContent({
  plate,
  onHide,
}: {
  /** Her section shows (the desk's stored choice); D2's panel renders only shown. */
  readonly plate: boolean;
  /** Hide her: her corner key's press on the desk (the frame's write). */
  readonly onHide: () => void;
}): JSX.Element {
  const runtimeMode = useUiStore((s) => s.runtimeMode);
  const activeSessionId = useUiStore((s) => s.activeSessionId);
  const presence = useVexPresence();
  const lighter = runtimeMode === "lighter";
  const studio = runtimeMode === "studio";

  // The inspect view: only this session's call, and a session switch closes it.
  const inspect = useToolInspectStore((s) => s.inspect);
  const closeToolInspect = useToolInspectStore((s) => s.closeToolInspect);
  const inspectSessionId = studio ? null : activeSessionId;
  const lastSession = useRef(inspectSessionId);
  useEffect(() => {
    if (lastSession.current === inspectSessionId) return;
    lastSession.current = inspectSessionId;
    closeToolInspect();
  }, [inspectSessionId, closeToolInspect]);
  const shownInspect =
    inspect !== null && inspectSessionId !== null && inspect.sessionId === inspectSessionId
      ? inspect
      : null;
  const inspecting = shownInspect !== null;

  return (
    <>
      {shownInspect !== null ? (
        <div className="vex-vs__inspect">
          <button
            type="button"
            onClick={closeToolInspect}
            className="vex-vs__back"
          >
            <LineBack size={14} />
            Back
          </button>
          <BookInspectPanel inspect={shownInspect} />
        </div>
      ) : null}

      <div
        data-vex-area="vex-sidebar-body"
        hidden={inspecting}
        className="vex-vs__body"
      >
        {lighter ? (
          <VexDeskBody plate={plate} onHide={onHide} presence={presence} />
        ) : (
          <VexColumnBody presence={presence} />
        )}
      </div>
    </>
  );
}

/**
 * The desk's column (the approved desk plate, unchanged by D2): the
 * console's top block, her section laid over it, and the desk chat under
 * her strip. While her section is open the chat's view starts at her foot
 * (section 3.6): the desk passes her overhang to the transcript's scroll
 * model as its view inset (`useDeskViewInset`), so a send, a landing on the
 * head or a jump puts its row below her, and opening or closing her moves
 * nothing on screen.
 */
function VexDeskBody({
  plate,
  onHide,
  presence,
}: {
  readonly plate: boolean;
  readonly onHide: () => void;
  readonly presence: ReturnType<typeof useVexPresence>;
}): JSX.Element {
  const missions = useAllMissions();
  const deskRef = useRef<HTMLDivElement | null>(null);
  const inset = useDeskViewInset(deskRef, plate);
  // THE QUIET LINE (owner decision, 2026-12-13): nothing waiting and no
  // mission running fold the top block to one muted row. A card in the desk
  // chat keeps the full block (the chat's own pending read, the query key
  // the frame and the chat already hold), so the block never opens after
  // the card has drawn.
  const activeSessionId = useUiStore((s) => s.activeSessionId);
  const pending = usePendingApprovals(activeSessionId);
  const cardWaiting = pending.data !== undefined && pending.data.ok && pending.data.data.length > 0;
  const quiet = consoleQuietOf(presence.needsYou, missions, cardWaiting);
  return (
    <>
      {quiet ? <VexConsoleQuiet /> : <VexConsoleTop needsYou={presence.needsYou} missions={missions} />}
      {/* No corner key on the desk (owner decision, 2026-12-13): the
        * header's Vex key is its one Show/Hide, and closed she folds away
        * to nothing rather than to the strip. */}
      <VexPortraitPlate state={presence.state} open={plate} onHide={onHide} corner={false} />
      <div ref={deskRef} data-vex-area="vex-desk-chat" data-vex-view-inset={inset} className="vex-vs__desk">
        <div ref={setVexSidebarSlot} data-vex-area="vex-sidebar-slot" className="vex-vs__slot" />
        <TranscriptViewInsetContext.Provider value={inset}>
          <LighterChatRail />
        </TranscriptViewInsetContext.Provider>
      </div>
    </>
  );
}

/**
 * Her overhang on the desk chat, in px: how far her open section reaches
 * below the top of the chat's view (her section's foot less the chat's top:
 * her whole 216 from a 1024 window up, 132 under, now the desk has no strip),
 * measured, so a zoom or a new size needs no number here. 0 while she is
 * folded. Measured in a layout effect, so the transcript takes the new inset
 * in the same frame her choice changes, before anything paints.
 */
function useDeskViewInset(deskRef: RefObject<HTMLDivElement | null>, open: boolean): number {
  const [inset, setInset] = useState(0);
  useLayoutEffect(() => {
    const desk = deskRef.current;
    if (desk === null) return;
    const measure = (): void => {
      setInset(open ? deskOverhang(desk) : 0);
    };
    measure();
    if (!open || typeof ResizeObserver === "undefined") return;
    const section = kimmSectionOf(desk);
    const observer = new ResizeObserver(measure);
    observer.observe(desk);
    if (section !== null) observer.observe(section);
    return () => {
      observer.disconnect();
    };
  }, [deskRef, open]);
  return inset;
}

function kimmSectionOf(desk: HTMLElement): HTMLElement | null {
  return desk.parentElement?.querySelector<HTMLElement>('[data-vex-area="kimm-section"]') ?? null;
}

/** Her section's foot below the chat's own top (the desk under its strip padding), whole px. */
function deskOverhang(desk: HTMLElement): number {
  const section = kimmSectionOf(desk);
  if (section === null) return 0;
  const padding = Number.parseFloat(getComputedStyle(desk).paddingTop);
  const viewTop = desk.getBoundingClientRect().top + (Number.isFinite(padding) ? padding : 0);
  return Math.max(0, Math.round(section.getBoundingClientRect().bottom - viewTop));
}
