/**
 * Main app shell in D2's order (docs/design/H3-DESKTOP.md section 6, the
 * owner's decisions of 2026-11-09 and 2026-11-10; section 1 for H3's cells
 * and rows, which D2 keeps),
 *
 *   left sidebar (the chats) | centre (the chat, to the right edge)
 *                                            [Vex's panel over its top right]
 *
 * on grid tracks solved by `lib/shell-columns.ts`, plus the new-session modal.
 * Vex's panel is a fixed 280 box docked at the chat's top right, under the
 * header and as tall as what it holds, in the agent shell and Studio, after
 * the chat in the DOM; the chat's own ground shows under it. The Lighter desk
 * keeps its own order, rail | desk | Vex (H3-DESKTOP.md section 4.9, the
 * approved desk plate). Under 1024 her console is the line over the chat,
 * before it in the DOM.
 * The grid also has H3's two window-wide rows (docs/design/H3-DESKTOP.md
 * section 1.1), a header row over the columns and a bottom row under them.
 * The frame owns viewport measurement, the chats panel, the derived Vex
 * auto-close and Lighter's chat share drag; column CONTENT belongs to
 * SessionsList / StudioSidebar / SessionPanel / VexSidebar.
 *
 * - THE HEADER (`ShellHeader`, H3-DESKTOP.md section 1.3) is the first row,
 *   one row of cells across the window and its drag region: the logo cell
 *   and the sidebar key over the left column, the chat's title and the
 *   title bar's cluster (`RunningHead`, mounted once) over the centre, the
 *   Vex key over the Vex column, the static Mainnet and Real funds, and
 *   the caption buttons' reserve. The columns stand under it. On the desk
 *   the title cell holds the desk's own head cells (`LighterSidebar`) and
 *   the Vex key stands at the right end, over her column.
 *
 * - The LEFT column hosts the sessions sidebar in agent mode, the Studio
 *   projects and explorer in Studio, and the rail on the Lighter desk. Its
 *   widths are fixed (H3's 248 and the 76px rail); there is no drag handle.
 *   Under 1280 it is the rail at every moment, and its key slides the chats
 *   panel over the chat instead (`ChatsPanel`, H3-DESKTOP.md section
 *   4.12), so no track changes; Studio's rail opens its files drawer there.
 *   On the desk it is the rail at every width, its Expand the visit's own.
 * - The CENTRE is the mode's surface. Pages (Memory, Settings, Portfolio and
 *   the rest) open INSIDE the centre (`ShellScreens`), so both sidebars stay
 *   standing.
 * - VEX'S PANEL (`VexSidebar`, H3-DESKTOP.md section 6.3) is shown in chat
 *   by default, hidden by default on the table pages and on the Lighter desk
 *   (where it is the right-hand column); the welcome keeps it (H3-DESKTOP.md
 *   section 1.7). The header's Vex key and Cmd or Ctrl + Shift + B show and
 *   hide her, on the desk too.
 *
 * `data-vex-shell="true"` scopes the shell tokens; `data-vex-screen="appShell"`
 * stays the e2e/test selector. The Lighter desk stands in H3's frame
 * (`data-vex-frame="desk"`): the header row with the desk's own cells, the
 * rail, the desk and the desk chat, and the bottom row's account cell.
 */

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type JSX,
} from "react";
import { selectVexOpen, useUiStore, vexPageClass, type RuntimeMode } from "../../stores/uiStore.js";
import { useLighterAnalysisStore } from "../../stores/lighterAnalysisStore.js";
import {
  LIGHTER_CHAT_MIN,
  computeDeskColumns,
  computeH3ShellColumns,
  deskChatDragMax,
  deskGridTemplateColumns,
  deskVexWidth,
  H3_CONSOLE_LINE_HEIGHT,
  h3GridTemplateColumns,
  h3ShellTier,
  shellColumnOrder,
  shellFrameKind,
  shellGridTemplateRows,
  shellHeadTemplateColumns,
  type ShellColumnName,
  type ShellColumns,
} from "../../lib/shell-columns.js";
import { CHATS_PANEL_ID, ChatsPanel, type ChatsPanelFocus } from "./ChatsPanel.js";
import { relayPage } from "./page-relay.js";
import { SessionCreator } from "./SessionCreator.js";
import { SessionPanel } from "./SessionPanel.js";
import { SessionsList } from "./SessionsList.js";
import { SidebarProfile } from "./SidebarProfile.js";
import { ShellHeader } from "./ShellHeader.js";
import { StudioCenter } from "./studio/StudioCenter.js";
import { StudioSidebar } from "./studio/sidebar/StudioSidebar.js";
import { AgentLaunchFormHost } from "./token-launch/AgentLaunchFormHost.js";
import { BoardModalHost } from "./Board/BoardModalHost.js";
import { BoardGrid } from "./Board/BoardGrid.js";
import { BoardModalChrome } from "./Board/BoardModalChrome.js";
import { BoardSubtitle } from "./Board/BoardSubtitle.js";
import { BoardSpotlightWithChart } from "./Board/BoardSpotlightWithChart.js";
import { AskVexPanel } from "./Board/AskVexPanel.js";
import { ConnectionBanner } from "../../components/ui/connection-banner.js";
import {
  ErrorBoundary,
  ErrorBoundaryFallback,
  type ErrorBoundaryAction,
} from "../../components/ui/error-boundary.js";
import { useNetworkOnline } from "../../lib/use-network-online.js";
import { useEngineErrorRetentionSync } from "../../lib/api/engine-errors.js";
import { useInferenceNoticeRetentionSync } from "../../lib/api/inference-notices.js";
import { useUserMcpNotices } from "../../lib/user-mcp-notices.js";
import { usePriceAlertNotices } from "../../lib/api/alerts.js";
import { useAskUserLiveSync } from "../../lib/api/ask-user.js";
import { useWalletActivityNotices } from "../../lib/api/followed-wallets.js";
import {
  useActivityProgressInvalidation,
  useActivityResolvedInvalidation,
} from "../../lib/api/portfolio.js";
import { ShellDragHandle } from "./ShellDragHandle.js";
import { useDeskReviewShowing } from "./lighterTrading/desk-review-slot.js";
import { usePendingApprovals } from "../../lib/api/approvals.js";
import { ShellScreens } from "./screens/ShellScreens.js";
import { LighterCenter } from "./lighterTrading/LighterCenter.js";
import { LighterSidebar } from "./lighterTrading/LighterSidebar.js";
import { AgentLighterSetupHost } from "./lighterTrading/AgentLighterSetupHost.js";
import { NeedsYouBand, needsYouBandSessionOf, needsYouBandShownOf } from "../vex/NeedsYouBand.js";
import { useNeedsYouNoticeClicks } from "../vex/needs-you-open.js";
import { VexSidebar } from "../vex/VexSidebar.js";
import { useVexToggleShortcut } from "../vex/useVexToggleShortcut.js";
import { BAND_HOLD_REASONS, BandHoldProbe } from "../vex/band-hold.js";
import { startWideZoom } from "../../lib/wide-zoom.js";
import { useVexPanelGeometry } from "./vex-panel-geometry.js";

import { LockVexControl } from "./LockVexControl.js";

export function AppShell(): JSX.Element {
  return <LockVexControl><AppShellContent /></LockVexControl>;
}

function AppShellContent(): JSX.Element {
  // App-wide engine-error RETENTION. Mounted here, not per session: a wake or
  // compact failure for a session the user is not currently looking at must
  // still be waiting for them when they select it.
  useEngineErrorRetentionSync();
  useInferenceNoticeRetentionSync();
  // F12: a user MCP server changed its tools or stopped answering.
  useUserMcpNotices();
  // F01: a fired price alert raises its notice wherever the user is, and the
  // ones that fired with no window open are shown once on mount.
  usePriceAlertNotices();
  // Ask-user: a question asked or settled in any session re-reads the card and
  // Needs you, so a question in a background session still surfaces.
  useAskUserLiveSync();
  useWalletActivityNotices();
  // A click on the "Vex needs you" system notification opens its item, or
  // the Needs you page; main brought the window forward first.
  useNeedsYouNoticeClicks();
  // App-wide activity pushes (settled and progress) refresh the portfolio
  // queries wherever the user is, not only on the Portfolio page. Mounted
  // once, here (the page mounts none of its own), so each push invalidates
  // the portfolio queries once.
  useActivityResolvedInvalidation();
  useActivityProgressInvalidation();
  const activeSessionId = useUiStore((s) => s.activeSessionId);
  const activeProjectId = useUiStore((s) => s.activeProjectId);
  const runtimeMode = useUiStore((s) => s.runtimeMode);
  const theme = useUiStore((s) => s.theme);
  const createSessionOpen = useUiStore((s) => s.createSessionOpen);
  const openCreateSession = useUiStore((s) => s.openCreateSession);
  const closeCreateSession = useUiStore((s) => s.closeCreateSession);

  return (
    // `relative isolate`: anchors the frame and traps the shell's z-layering
    // in one stacking context.
    <main
      className="relative isolate flex h-screen w-screen overflow-hidden bg-[var(--vex-surface-0)] text-foreground"
      data-vex-shell="true"
      data-vex-theme={theme}
      data-vex-screen="appShell"
      // The mode the shell is dispatching. `data-vex-screen` is UNCHANGED and
      // stays the e2e selector in BOTH modes: Studio is a mode inside the app
      // shell, never a new View member.
      data-vex-runtime-mode={runtimeMode}
    >
      <ShellFrame
        runtimeMode={runtimeMode}
        activeSessionId={activeSessionId}
        activeProjectId={activeProjectId}
        onCreate={(initialMessage) => openCreateSession(initialMessage ?? null)}
      />

      <SessionCreator
        open={createSessionOpen}
        onOpenChange={(next) => {
          if (!next) closeCreateSession();
        }}
      />
      <AgentLighterSetupHost sessionId={activeSessionId} />
    </main>
  );
}

/**
 * The centre boundary's way out of a page that throws: close it. Module-level
 * so the array identity is stable across renders; offered only while a page is
 * open (the base surfaces have no page to close).
 */
const CLOSE_PAGE_ACTIONS: readonly ErrorBoundaryAction[] = [
  {
    label: "Close this page",
    onSelect: () => {
      useUiStore.getState().setShellRoute({ kind: "none" });
    },
  },
];
const NO_ACTIONS: readonly ErrorBoundaryAction[] = [];

/**
 * The frame: measures its own box (rAF-throttled ResizeObserver), decides
 * what each sidebar is asked to be, solves the tracks, and hosts Lighter's
 * chat share handle. The Vex auto-close is DERIVED from the solve (the stored
 * choice is never rewritten, so widening the window restores an open Vex).
 */
function ShellFrame({
  runtimeMode,
  activeSessionId,
  activeProjectId,
  onCreate,
}: {
  readonly runtimeMode: RuntimeMode;
  readonly activeSessionId: string | null;
  readonly activeProjectId: string | null;
  readonly onCreate: (initialMessage?: string) => void;
}): JSX.Element {
  const leftOpen = useUiStore((s) => s.leftOpen);
  const setLeftOpen = useUiStore((s) => s.setLeftOpen);
  const sidebarNarrowExpanded = useUiStore((s) => s.sidebarNarrowExpanded);
  const setSidebarNarrowExpanded = useUiStore((s) => s.setSidebarNarrowExpanded);
  const vexOpen = useUiStore(selectVexOpen);
  // The table pages (Portfolio, Board, Settings and the rest): the one place
  // her column itself folds (docs/design/H3-DESKTOP.md section 1.9).
  const tablePage = useUiStore((s) => vexPageClass(s) === "pages");
  const setVexOpen = useUiStore((s) => s.setVexOpen);
  const lighterChatShare = useLighterAnalysisStore((s) => s.desk.chatShare);
  const saveLighterDesk = useLighterAnalysisStore((s) => s.saveDesk);
  const setActiveProjectId = useUiStore((s) => s.setActiveProjectId);
  const shellRouteKind = useUiStore((s) => s.shellRoute.kind);
  const [lighterZen, setLighterZen] = useState(false);
  const [zenAssistantOpen, setZenAssistantOpen] = useState(false);
  const [zenControlsOpen, setZenControlsOpen] = useState(false);

  const frameRef = useRef<HTMLDivElement | null>(null);
  const [viewport, setViewport] = useState(() =>
    typeof window === "undefined" ? 0 : window.innerWidth,
  );

  // THE WIDE ZOOM (docs/design/H3-DESKTOP.md section 1.11): `--vex-zoom` on
  // <html> for as long as the shell stands, set before its first paint.
  useLayoutEffect(() => startWideZoom(), []);

  // Track the frame's own box (not the window): rAF-throttled ResizeObserver.
  // jsdom has no ResizeObserver; viewport stays at innerWidth there.
  useEffect(() => {
    const el = frameRef.current;
    if (el === null || typeof ResizeObserver === "undefined") return undefined;
    let raf: number | null = null;
    const observer = new ResizeObserver(() => {
      raf ??= requestAnimationFrame(() => {
        raf = null;
        const width = el.getBoundingClientRect().width;
        if (width > 0) setViewport(width);
      });
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
      if (raf !== null) cancelAnimationFrame(raf);
    };
  }, []);

  const lighter = runtimeMode === "lighter";
  const studio = runtimeMode === "studio";
  // The desk's rail Expand (docs/design/H3-DESKTOP.md section 4.9, the
  // approved desk plate): the 248 chats column for this visit only, never
  // saved, so every visit to the desk starts on the 76 rail.
  const [deskChatsExpanded, setDeskChatsExpanded] = useState(false);
  useEffect(() => {
    if (lighter) return;
    setLighterZen(false);
    setZenAssistantOpen(false);
    setZenControlsOpen(false);
    setDeskChatsExpanded(false);
  }, [lighter]);

  const setZenMode = useCallback((next: boolean): void => {
    setLighterZen(next);
    setZenAssistantOpen(false);
    setZenControlsOpen(false);
    setSidebarNarrowExpanded(false);
  }, [setSidebarNarrowExpanded]);

  const openZenAssistant = useCallback((): void => {
    setZenAssistantOpen(true);
    setSidebarNarrowExpanded(false);
    if (activeSessionId === null) {
      onCreate();
      return;
    }
    requestAnimationFrame(() => {
      document.querySelector<HTMLTextAreaElement>('textarea[data-vex-composer-field]')
        ?.focus({ preventScroll: true });
    });
  }, [activeSessionId, onCreate, setSidebarNarrowExpanded]);

  // Escape in Zen closes Zen's own panels, then Zen, and never Vex
  // (docs/design/H3-DESKTOP.md sections 3.5 and 4.4: Esc never closes her).
  // Her overlay is not Zen's to close: leaving Zen with her open keeps her
  // open, on the desk's own chat column (the desk's stored choice).
  useEffect(() => {
    if (!lighter || !lighterZen) return undefined;
    const onZenKey = (event: KeyboardEvent): void => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      if (zenControlsOpen) {
        setZenControlsOpen(false);
        return;
      }
      if (zenAssistantOpen) setVexOpen(true);
      setZenMode(false);
    };
    window.addEventListener("keydown", onZenKey);
    return () => window.removeEventListener("keydown", onZenKey);
  }, [lighter, lighterZen, setZenMode, setVexOpen, zenAssistantOpen, zenControlsOpen]);

  // THE TIERS. The agent shell and Studio stand on H3's
  // (docs/design/H3-DESKTOP.md sections 1.2 and 4.12): from 1280 up the
  // chats column is the stored choice, and the sidebar key folds it; under
  // 1280 the solver keeps it the 76px rail whatever is stored, and the key
  // slides the CHATS PANEL over the chat instead (`ChatsPanel`): a box,
  // never a track, so a waiting card never moves while it opens or closes
  // (section 3.6, the money rule). The panel is the visit's own and closes
  // when the window grows into the wide tier. Studio's rail opens its own
  // files drawer there. The Lighter desk has no tiers of its own: its chats
  // column is the 76 rail at every width, its Expand the visit's own
  // (`deskChatsExpanded`), offered from 1024 up; the ephemeral flag opens
  // the desk's drawer (Markets and sessions) instead.
  const tier = h3ShellTier(viewport);
  const panelTier = !lighter && tier !== "wide";
  useEffect(() => {
    if (!lighter) setSidebarNarrowExpanded(false);
  }, [lighter, setSidebarNarrowExpanded]);
  const [chatsPanel, setChatsPanel] = useState<{
    readonly open: boolean;
    readonly focus: ChatsPanelFocus;
  }>({ open: false, focus: "list" });
  const chatsPanelOn = panelTier && runtimeMode === "agent";
  useEffect(() => {
    if (!chatsPanelOn) setChatsPanel((current) => (current.open ? { ...current, open: false } : current));
  }, [chatsPanelOn]);
  const openChatsPanel = useCallback((focus: ChatsPanelFocus): void => {
    setChatsPanel({ open: true, focus });
  }, []);
  const closeChatsPanel = useCallback((): void => {
    setChatsPanel((current) => (current.open ? { ...current, open: false } : current));
  }, []);
  // Under 1024 the desk's rail has no Expand, so an Expand left open there
  // is gone, and the next visit to 1024 and up starts on the rail.
  const deskBand = lighter && tier === "band";
  useEffect(() => {
    if (deskBand) setDeskChatsExpanded(false);
  }, [deskBand]);
  // The stored choice; the solver reads it from 1280 up only.
  const leftAsked = leftOpen;
  const toggleSidebar = useCallback((): void => {
    if (lighter) setDeskChatsExpanded((current) => !current);
    else if (panelTier) setChatsPanel((current) => ({ open: !current.open, focus: "list" }));
    else setLeftOpen(!leftOpen);
  }, [lighter, panelTier, setLeftOpen, leftOpen]);
  // The desk's drawer, Markets and sessions, hung from its title cell.
  const toggleDeskDrawer = useCallback((): void => {
    setSidebarNarrowExpanded(!sidebarNarrowExpanded);
  }, [sidebarNarrowExpanded, setSidebarNarrowExpanded]);

  // An open page covers the welcome and is not part of it: the title bar
  // keeps the page's name. H3's welcome keeps her column
  // (docs/design/H3-DESKTOP.md section 1.7), so it never enters a solve.
  const pageOpen = useUiStore((s) => s.shellRoute.kind !== "none");
  const zen = lighter && lighterZen;
  // THE TRACKS. The agent shell and Studio: D2's solve, chats | chat, the
  // chat to the window's right edge and Vex's panel a fixed 280 box over its
  // top right, the welcome's included. In a chat her panel's room never
  // depends on her choice: hiding Vex takes the panel away and keeps its
  // room (docs/design/H3-DESKTOP.md sections 3.6 and 6, the money rule), so
  // nothing about her reaches the solve. On a table page hiding her folds
  // her to the page's strip (section 1.9), the page taking the room. The
  // Lighter desk: its own solve (`computeDeskColumns`), the rail,
  // the desk and her column, the desk chat, at its stored share; it stands
  // whatever she shows, her section a box over it (the approved desk plate).
  const h3Cols = lighter
    ? null
    : computeH3ShellColumns({ viewport, chats: leftAsked, vexStrip: tablePage && !vexOpen });
  const deskCols = lighter
    ? computeDeskColumns({
        viewport,
        share: lighterChatShare,
        chatsExpanded: deskChatsExpanded,
        zen,
      })
    : null;
  const cols: ShellColumns =
    h3Cols !== null
      ? { left: h3Cols.chats, center: h3Cols.chat, vex: h3Cols.vex }
      : deskCols !== null
        ? { left: deskCols.chats, center: deskCols.desk, vex: deskCols.vex }
        : { left: 0, center: viewport, vex: 0 };
  const colsRef = useRef(cols);
  colsRef.current = cols;
  // Under 1024 Vex is the band under the header, over the chat
  // (docs/design/H3-DESKTOP.md section 1.10): no track of her own, a row.
  const band = h3Cols?.vexSeat === "band";
  // The chats panel slides out of the rail over the chat (D2: the chat, not
  // Vex's column, stands beside the rail), so in the agent shell it always
  // lies over what is read, and the chat rests behind it until it closes.
  const chatsPanelCovers = !lighter;
  // While the panel is open its scrim lies over the rest of the window, Vex's
  // panel (the console and the bars at its foot, the band under 1024)
  // included, so all of it rests (`inert`) until it closes: Tab and a screen
  // reader never reach what the panel covers (VEX Cloud's nav-parts.tsx, the
  // panel's inert scope; docs/design/H3-DESKTOP.md section 4.12).
  const chatsPanelOverVex = chatsPanelOn && chatsPanel.open;
  // UNDER 1024, HER BAND (docs/design/H3-DESKTOP.md section 1.10; VEX
  // Cloud's 768 to 1023 layout and PD-12). Her section is a band over the
  // chat's top, under the console line. It starts closed on every visit and
  // a press holds for the session only (`vexOpenNarrow`, never persisted;
  // nothing here writes `vexOpenChat` or `vexOpenPages`). It RESTS while a
  // turn runs, a card waits or the composer is in use (`BandHoldProbe`, which
  // reads it only under 1024 and reports before paint; until it has, the
  // band rests): closed
  // whatever was chosen, its keys saying why, so a waiting card is never
  // under it and never moves when it opens or closes.
  const narrowOpen = useUiStore((s) => s.vexOpenNarrow);
  const setVexOpenNarrow = useUiStore((s) => s.setVexOpenNarrow);
  const [bandHold, setBandHold] = useState<string | null>(BAND_HOLD_REASONS.turn);
  const bandProbed = band && !lighter;
  useEffect(() => {
    // Leaving the band forgets the last hold: the next entry rests until read.
    if (!bandProbed) setBandHold(BAND_HOLD_REASONS.turn);
  }, [bandProbed]);
  const bandOpen = band && !lighter && narrowOpen && bandHold === null;
  // There is no derived close, so Vex is shown exactly when asked: her
  // panel where its room stays (a chat), the panel and its room on a table
  // page, her section on the desk, and under 1024 her band, as its own
  // choice and its hold say.
  const vexEffectiveOpen = !zen && (band ? bandOpen : vexOpen && cols.vex > 0);
  // Whether her panel's room (her column on the desk, or the band) stands at
  // all, whatever she shows in it.
  const vexColumnStands = cols.vex > 0 || band;
  // THE VEX TOGGLE, as the frame solved it: her panel in a chat, her
  // section on the Lighter desk, the column on a table page, the band under
  // 1024. The header's VEX key (H3's Vex key on the desk), the desk's corner
  // key, the console line and the shortcut all press this one; it writes the stored choice as ever (the desk's own,
  // `vexOpenLighter`), and under 1024 the session's own. Zen has no column:
  // no toggle.
  const vexToggle = zen
    ? null
    : band
      ? {
          open: bandOpen,
          held: bandHold,
          onToggle: () => {
            if (bandHold === null) setVexOpenNarrow(!bandOpen);
          },
        }
      : { open: vexEffectiveOpen, onToggle: () => setVexOpen(!vexEffectiveOpen) };
  // Cmd or Ctrl + Shift + B from anywhere in the shell
  // (docs/design/H3-DESKTOP.md section 4.4), bound here for as long as the
  // shell stands rather than inside a key that may not be mounted.
  useVexToggleShortcut(vexToggle);
  const rail = h3Cols !== null ? h3Cols.chatsRail : deskCols?.chatsRail ?? true;
  // What the left column's content renders: the solved column (open, or its
  // rail). The desk's drawer has its own flag (`sidebarNarrowExpanded`).
  const sidebarCollapsed = rail;
  const deskDrawerOpen = lighter && sidebarNarrowExpanded;

  // The chat share drag base is the rendered width captured at drag start
  // (grabbing a concession-clamped chat must not jump back to the stored
  // share); it stays frozen for the whole gesture so dx deltas do not compound.
  const chatBase = useRef(0);
  const [dragging, setDragging] = useState(false);
  const onDragEnd = useCallback(() => setDragging(false), []);
  const onChatStart = useCallback(() => {
    chatBase.current = colsRef.current.vex;
    setDragging(true);
  }, []);
  const onChatDrag = useCallback(
    (dx: number) => {
      if (viewport > 0) saveLighterDesk({ chatShare: (chatBase.current - dx) / viewport });
    },
    [viewport, saveLighterDesk],
  );
  // The sidebars have fixed widths; the one drag left is the desk chat's
  // share. The desk keeps its chat on the right (`shellColumnOrder`), so the
  // handle grips the seam between the desk and her column, `viewport -
  // cols.vex` from the frame's left, and a drag to the left (dx < 0) widens
  // it, 300 to 520 (the approved desk plate).
  //
  // THE MONEY RULE ON THE DESK (docs/design/H3-DESKTOP.md section 3.6): the
  // drag is the one thing that moves her column's edge, and with it the
  // desk's own Review order card in the ticket's column. So while a desk
  // review or a card in the desk chat waits, the handle is not drawn at all,
  // and nothing can move a waiting card. The read is the chat's own pending
  // list (the query key the desk and the desk chat already hold, no new IPC).
  const deskReviewShowing = useDeskReviewShowing();
  const deskPending = usePendingApprovals(lighter ? activeSessionId : null);
  const deskChatCardWaiting = lighter
    && deskPending.data !== undefined
    && deskPending.data.ok
    && deskPending.data.data.some((row) => row.origin !== "desk");
  const deskCardWaiting = deskReviewShowing || deskChatCardWaiting;
  const chatHandle = lighter && !zen && !deskCardWaiting;
  const frameKind = shellFrameKind(runtimeMode);

  // A PAGE RE-LAYS AT THE PRESS (docs/design/H3-DESKTOP.md sections 1.9 and
  // 3.6, EC-26). H3's tracks never animate (shell.css): on a table page,
  // Show Vex and Hide Vex snap the page into its new width, and the page then
  // fades in from 0.4 while her column, opening, wipes in from its top
  // (`page-relay.ts`). Only her stored choice flipping while the same table
  // page stands counts: arriving on a page, leaving one or the band moves
  // nothing.
  const centreRef = useRef<HTMLElement | null>(null);
  const vexColumnRef = useRef<HTMLDivElement | null>(null);
  const relayWas = useRef({ page: tablePage, open: vexOpen });
  useLayoutEffect(() => {
    const was = relayWas.current;
    relayWas.current = { page: tablePage, open: vexOpen };
    if (lighter || tier === "band" || !tablePage || !was.page || was.open === vexOpen) return;
    relayPage(centreRef.current, vexColumnRef.current, vexOpen);
  }, [lighter, tier, tablePage, vexOpen]);

  // HER PANEL'S FLOOR AND HEIGHT (docs/design/H3-DESKTOP.md section 6.3):
  // where her panel stands, the frame measures the top of the chat's
  // composer group (her panel never comes down past it) and her panel's own
  // height (the chat's scrollbar starts under it). A page covers the
  // composer and Studio has none, so there only her height is read.
  useVexPanelGeometry(frameRef, centreRef, vexColumnRef, {
    active: h3Cols?.vexSeat === "column",
    composer: runtimeMode === "agent" && !pageOpen,
  });

  const networkOnline = useNetworkOnline();

  // Every track is a LENGTH: on the Lighter desk the 300ms track transition
  // then only ever interpolates length-to-length (`auto` <-> length is not
  // interpolable and once swept the right column through the centre on the
  // welcome edge). H3's frame never animates a track (shell.css).
  const frameStyle: CSSProperties &
    Record<"--vex-vex-track" | "--vex-chat-track" | "--vex-overlay-left", string> &
    Partial<Record<"--lit-zen-seat" | "--vex-panel-w", string>> = {
    // chats | chat, her panel over the chat (docs/design/H3-DESKTOP.md
    // section 6); the Lighter desk's own order, rail | desk | Vex.
    gridTemplateColumns:
      h3Cols !== null
        ? h3GridTemplateColumns(h3Cols)
        : deskCols !== null
          ? deskGridTemplateColumns(deskCols)
          : "0px minmax(0, 1fr) 0px",
    // head | body | foot (docs/design/H3-DESKTOP.md section 1.1): the header
    // row holds the header's cells, the bottom row the account cell, the
    // tagline cell and the chat's composer seat (section 1.8). On the desk
    // the bottom row holds the account cell under the rail; the desk and the
    // desk chat run on to the window's foot. Zen has neither row: its one
    // row is the chart's own toolbar (`ZenRow.tsx`).
    gridTemplateRows: shellGridTemplateRows({ head: !zen, foot: !zen, band, zoomFoot: !lighter }),
    // The solved Vex width (her panel in the shell, her column on the desk),
    // for R3's running-head reserve (title-bar.css).
    "--vex-vex-track": `${cols.vex}px`,
    // Where a page starts in the window: where the chat does, past the
    // chats (the shell), past the rail (the desk). The page itself
    // sits inside the centre (shell.css resets it there); this value is the
    // frame-level box its entrance morph measures against.
    "--vex-overlay-left": `${h3Cols === null ? cols.left : h3Cols.chatLeft}px`,
    // The chat's track, for the reading line (`--vex-read-x`, shell.css).
    "--vex-chat-track": `${String(cols.center)}px`,
    // Her panel's room at the chat's right, shown or hidden: the reading
    // column, a page and Studio's centre stand clear of it (shell.css). 0
    // where she has no panel (the band, a page's strip).
    ...(h3Cols !== null ? { "--vex-panel-w": `${String(h3Cols.vex)}px` } : {}),
    // Zen's desk chat stands in her column's seat, over the chart: as wide
    // as her column on the desk, so leaving Zen with her open keeps her box.
    ...(zen ? { "--lit-zen-seat": `${deskVexWidth(viewport, lighterChatShare)}px` } : {}),
  };

  // THE NEEDS-YOU BAND (Phase B, B2; NeedsYouBand.tsx): from 1024 up in the
  // agent shell and Studio, while her panel, whose console lists every
  // decision, is hidden, and never on the Needs you page itself. The band
  // then draws only what waits outside the chat on screen (Studio shows no
  // chat), and nothing at all while that chat holds a waiting decision, so it
  // never moves a docked card. Under 1024 the console line keeps the job;
  // the desk keeps its own.
  const needsBandShown = needsYouBandShownOf({
    runtimeMode,
    narrow: band || tier === "band",
    vexShown: vexEffectiveOpen,
    routeKind: shellRouteKind,
  });

  // The header's cells over the columns (docs/design/H3-DESKTOP.md sections
  // 1.3 and 6.2), on its own grid: the chats cells over the chats track, the
  // VEX cell over Vex's panel at the right, 280 even where a page's strip
  // folds her (the frame solved without the fold), and as wide as what it
  // holds in the band, which has no panel. On the desk the key
  // sits over her right-hand column, as wide as the key while it is closed.
  // Both share that column with the caption reserve.
  const headVex = lighter ? cols.vex : computeH3ShellColumns({ viewport, chats: leftAsked }).vex;
  const headColumns = shellHeadTemplateColumns({ chats: cols.left, vex: headVex > 0 ? headVex : null });

  // The three columns, each keyed so a change of order moves its node and
  // never remounts it, in the order `shellColumnOrder` gives the mode.
  /* TRACK 1 - the left sidebar, the chats column: the sessions sidebar
   * (agent), the projects and explorer (Studio), its rail on the Lighter desk.
   * The column stays overflow-visible so nothing the sidebar opens is
   * cut at its edge. */
  const leftColumn = (
    <div
      key="left"
      className="vex-left-page relative z-20 h-full min-h-0 min-w-0"
      data-vex-area="left-page"
      data-vex-left-page={rail ? "spine" : "page"}
    >
      {runtimeMode === "agent" ? (
        <div className="vex-left-page__content">
          <SessionsList
            onCreate={onCreate}
            collapsed={sidebarCollapsed}
            onToggleSidebar={toggleSidebar}
            // Under 1280 the rail's keys open the chats panel over the chat
            // rather than the column (section 4.12).
            chatsPanel={chatsPanelOn ? { open: chatsPanel.open, id: CHATS_PANEL_ID, onOpen: openChatsPanel } : undefined}
            headless
          />
        </div>
      ) : studio ? (
        <div className="vex-left-page__content">
          <StudioSidebar
            headless
            collapsed={sidebarCollapsed}
            onToggleSidebar={toggleSidebar}
            // Under 1280 the rail stays the rail (section 4.12): its files
            // open in the rail's drawer, over the chat, never the track.
            expandable={tier === "wide"}
            drawerTop={band ? H3_CONSOLE_LINE_HEIGHT : 0}
            activeProjectId={activeProjectId}
            onSelectProject={setActiveProjectId}
            onSelectWelcome={() => setActiveProjectId(null)}
          />
        </div>
      ) : cols.left > 0 ? (
        // The desk's chats column (H3-DESKTOP.md section 4.9): the 76 rail
        // at every width, New chat, Search, the nav; its Expand opens the
        // 248 for this visit only, and under 1024 it has none. The header
        // draws its logo cell and the bottom row its account cell. Keyed, so
        // the agent sidebar's own state never carries across a mode switch.
        <div key="lighter-rail" className="vex-left-page__content">
          <SessionsList
            onCreate={onCreate}
            collapsed={sidebarCollapsed}
            expandable={deskCols?.expandable ?? false}
            onToggleSidebar={toggleSidebar}
            headless
          />
        </div>
      ) : null}
    </div>
  );

  /* The desk's head cells (docs/design/H3-DESKTOP.md section 4.9): in the
   * header's title cell, where you are and the desk's three keys, and the
   * drawer they open. Zen has no header: its row is the chart's own
   * (`ZenRow.tsx`). */
  const deskHead = lighter ? (
    <LighterSidebar
      collapsed={!deskDrawerOpen}
      onToggleSidebar={toggleDeskDrawer}
      band={deskBand}
      onEnterZen={() => setZenMode(true)}
    />
  ) : null;
  // Zen's row (the approved `lighter-zen` plate): its fold key, Ask Vex and
  // Exit Zen, pressed in the chart's own toolbar.
  const zenControls = {
    controlsOpen: zenControlsOpen,
    assistantOpen: zenAssistantOpen,
    onToggleControls: () => setZenControlsOpen((current) => !current),
    onToggleAssistant: () => {
      if (zenAssistantOpen) setZenAssistantOpen(false);
      else openZenAssistant();
    },
    onExit: () => setZenMode(false),
  };

  /* The centre, the chat's column: the mode's surface under the header, and
   * the pages over it inside this column. The middle track in the agent
   * shell and Studio, and on the Lighter desk. */
  const centreColumn = (
    <section
      key="centre"
      ref={centreRef}
      className="vex-shell-centre relative z-10 flex h-full min-h-0 min-w-0 flex-col overflow-hidden"
      inert={chatsPanelOverVex && chatsPanelCovers}
    >
      {/* G10 - the offline row: only an actual outage renders it. A row of
        * the centre column under its head row (R3-MINIMAL.md section 12,
        * the d3x-offline mockup), so the left sidebar's New chat, Vex's
        * state line and the transcript's top all stay uncovered; a page
        * opened while offline starts under it (overlay.css). */}
      <ConnectionBanner
        reconnecting={!networkOnline}
        label="Offline: waiting for the network to come back"
      />

      {/* The Needs-you band (Phase B, B2): a row under the offline row,
        * only while a decision waits off screen. */}
      <NeedsYouBand shown={needsBandShown} activeSessionId={needsYouBandSessionOf(runtimeMode, activeSessionId)} />

      {/* The centre's own error boundary (R3-MINIMAL.md section 12): a
        * surface or page that throws is replaced by the recovery card
        * between the two sidebars, which stay standing. The header stays
        * outside it (it owns the approvals live sync). Reset by the mode,
        * the session and the page, so a healthy subject is never blacked
        * out by the one that failed. */}
      <ErrorBoundary
        surface="shell.centre"
        extent="region"
        resetKey={`${runtimeMode}:${activeSessionId ?? ""}:${shellRouteKind}`}
        actions={shellRouteKind === "none" ? NO_ACTIONS : CLOSE_PAGE_ACTIONS}
        fallback={(props) => (
          <div className="min-h-0 flex-1">
            <ErrorBoundaryFallback
              {...props}
              title="Something in Vex stopped rendering"
              extent="region"
            />
          </div>
        )}
      >
        <div className="min-h-0 flex-1">
          {/* In Lighter mode the conversation lives in the right column
           * (`LighterChatRail`), so the center is the desk alone. */}
          {lighter ? (
            <LighterCenter
              zenMode={lighterZen}
              onOpenZenAssistant={openZenAssistant}
              zenControls={zenControls}
            />
          ) : studio ? <StudioCenter /> : <SessionPanel />}
        </div>

        {/* Pages (Memory, Sessions, Settings, Portfolio, Board, Needs you,
          * the money registers): one paper sheet over the centre, absolute
          * inside this column so it never reflows a track. */}
        <ShellScreens />
      </ErrorBoundary>
    </section>
  );

  /* Vex: her panel over the chat's top right in the agent shell and Studio,
   * the welcome's included (shell.css), and her column on the Lighter desk
   * (track 3); under 1024 the console line over the chat; in Lighter's Zen
   * it is the desk chat over the chart, in her column's seat
   * (`--lit-zen-seat`, lighter-desk.css). */
  const vexColumn = (
    <div
      key="vex"
      ref={vexColumnRef}
      className="vex-shell-vex lit-zen-assistant relative z-10 h-full min-h-0 min-w-0 overflow-visible"
      inert={chatsPanelOverVex}
    >
      {/* Mounted in every session - the sidebar owns its hidden rendering,
       * so a fold never remounts the column. `vexColumnStands` folds the
       * solve into the open flag WITHOUT touching the stored choice, which
       * reaches the plate instead. */}
      <VexSidebar
        open={zen ? zenAssistantOpen : vexColumnStands}
        seat={band ? "band" : "column"}
        band={
          band && vexToggle !== null
            ? {
                open: bandOpen,
                held: bandHold,
                onToggle: vexToggle.onToggle,
                onClose: () => setVexOpenNarrow(false),
              }
            : undefined
        }
        // The stored choice shows or hides her panel (D2, section 6.4); its
        // room stays wherever the solve keeps it (a chat). Focus in the
        // panel goes to the header's key as it hides; on the desk only her
        // section folds, and focus stays.
        plate={vexOpen}
        stays={lighter}
        onHide={() => {
          if (zen) setZenAssistantOpen(false);
          else setVexOpen(false);
        }}
      />
    </div>
  );

  /* THE BOTTOM ROW (docs/design/H3-DESKTOP.md sections 1.8 and 6.5), 72 high
   * across the window in H3's frame:
   *   - the ACCOUNT cell under the chats column: the account row
   *     (`SidebarProfile`), moved out of the sidebars, which are headless
   *     here; on the rail, its box alone;
   *   - the chat's composer seat: the centre runs on into the row, so the
   *     composer ends at the window's foot under the chat, to the window's
   *     right edge (composer.css). Her bars are her panel's foot now
   *     (`VexColumnBody`), so the row has no cell of hers.
   * Each follows its column in the DOM, so focus reaches a column's foot
   * before the next column. */
  const accountCell = (
    <div
      key="account"
      className="vex-shell-account vex-ls"
      data-vex-area="account-cell"
      data-rail={rail || undefined}
    >
      <footer className="vex-ls-foot" data-rail-foot>
        <SidebarProfile sidebarOpen={!rail} />
      </footer>
    </div>
  );
  // On the desk the bottom row holds the account cell under the rail: the
  // desk and the desk chat run on to the window's foot (the approved desk
  // plate). Zen has no bottom row.
  // THE CHATS PANEL (section 4.12), right after the chats column in the DOM
  // so focus reaches it from the rail's key: under 1280, a box over the
  // chat beside the rail, never a track, and under its scrim Vex's panel
  // (which never reaches the chats panel's 248: the chat is at least 668
  // there). The chat behind it rests until it closes (`chatsPanelCovers`).
  const chatsPanelNode = chatsPanelOn ? (
    <ChatsPanel
      key="chats-panel"
      open={chatsPanel.open}
      focus={chatsPanel.focus}
      covers={chatsPanelCovers}
      onClose={closeChatsPanel}
    />
  ) : null;
  const columnOf: Readonly<Record<ShellColumnName, readonly JSX.Element[]>> = {
    chats: zen
      ? [leftColumn]
      : chatsPanelNode === null
        ? [leftColumn, accountCell]
        : [leftColumn, chatsPanelNode, accountCell],
    vex: [vexColumn],
    chat: [centreColumn],
  };

  return (
    <div
      ref={frameRef}
      className="vex-shell-frame relative z-10 h-full min-w-0 flex-1"
      style={frameStyle}
      data-vex-area="shell-frame"
      // H3's frame (the header row over the columns) in the agent shell and
      // Studio; the Lighter desk keeps R3's until its own restyle.
      data-vex-frame={frameKind}
      // Where Vex is drawn (H3): her column, the band under the header, or a
      // page's strip; the band's row placement keys off it (shell.css).
      data-vex-seat={h3Cols?.vexSeat}
      // Her panel over the chat's top right, shown or hidden (D2, section
      // 6.3): what rises from the composer's right end opens clear of it.
      data-vex-panel={h3Cols?.vexSeat === "column" ? (vexEffectiveOpen ? "shown" : "hidden") : undefined}
      data-vex-tier={tier}
      // Her band under 1024 stands over the chat's top: the chat's
      // transcript then starts under it (shell.css).
      data-vex-band={band ? (bandOpen ? "open" : "closed") : undefined}
      data-dragging={dragging || undefined}
      data-vex-sidebar-collapsed={sidebarCollapsed || undefined}
      data-lighter-zen={zen ? "true" : undefined}
      data-lighter-zen-assistant={lighter && zenAssistantOpen ? "open" : undefined}
      // A desk review waits in the ticket's place: the desk chat's SEND steps
      // down so its Approve is the window's one blue cell (lighter-chat.css).
      data-lighter-review={lighter && deskReviewShowing ? "waiting" : undefined}
      data-lighter-zen-controls={zen
        ? zenControlsOpen ? "open" : "closed"
        : undefined}
    >
      {/* THE HEADER, the frame's first child in every mode and layout: it
        * mounts the running head, and with it the approvals live sync, ONCE
        * (`ShellHeader.tsx`). Preload allows one subscriber per event kind
        * per window, so its place in the tree never changes. */}
      <ShellHeader
        runtimeMode={runtimeMode}
        activeSessionId={activeSessionId}
        empty={runtimeMode === "agent" && activeSessionId === null && !pageOpen}
        // The Vex key (the token chip on the Lighter desk) shows and hides
        // Vex as the frame SOLVED her (`vexToggle`); on the desk a column
        // its R3 solve closed reads closed. The welcome has her column too,
        // so the key stands there as well; Zen has no column, no toggle.
        vex={vexToggle}
        columns={headColumns}
        chatsRail={rail}
        onToggleSidebar={toggleSidebar}
        deskHead={deskHead}
      />

      {/* The columns in their order (docs/design/H3-DESKTOP.md section 6):
        * chats | chat | Vex in the agent shell and Studio, each with its
        * bottom row cell after it, so focus follows the screen; under 1024
        * the console line over the chat comes before it; the Lighter desk's
        * own rail | desk | Vex. */}
      {shellColumnOrder(runtimeMode, band).flatMap((name) => columnOf[name])}

      {/* Her band's hold under 1024, read only there (section 1.10). */}
      {bandProbed ? <BandHoldProbe onHold={setBandHold} /> : null}

      {chatHandle ? (
        <ShellDragHandle
          left={viewport - cols.vex}
          label="Resize the Vex panel"
          value={cols.vex}
          min={LIGHTER_CHAT_MIN}
          max={deskChatDragMax(viewport)}
          onStart={onChatStart}
          onDrag={onChatDrag}
          onEnd={onDragEnd}
        />
      ) : null}

      {/* §C3b - when the AGENT asks the user to launch a token, the consent
        * dialog opens ITSELF, centered, over the whole shell. Mounted at
        * frame level because the agent can ask while the right column is
        * collapsed. */}
      <AgentLaunchFormHost sessionId={activeSessionId} />

      {/* THE board modal, mounted once for the whole shell. A transcript card
        * binds it through `board-surface-store`; it renders nothing until one
        * does. Frame level, like the launch form, because a board must stay
        * open while its originating message scrolls out of the transcript. */}
      <BoardModalHost
        headerSlot={BoardModalChrome}
        subtitleSlot={BoardSubtitle}
        gridSlot={BoardGrid}
        spotlightSlot={BoardSpotlightWithChart}
        askSlot={AskVexPanel}
      />
    </div>
  );
}
