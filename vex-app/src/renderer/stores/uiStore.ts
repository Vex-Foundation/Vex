/**
 * Zustand UI-only store per skill §5.
 *
 * Layer rules:
 *  - Domain/IPC data lives in TanStack Query, NEVER here.
 *  - Persist whitelist is intentionally narrow (sidebarOpen). currentView
 *    is recomputed on launch; logBuffer is in-memory only.
 *  - logBuffer is bounded to MAX_RENDER_LOGS to honor skill §11 (no
 *    unbounded buffers).
 *
 * Theme: H3 is dark only, so `theme` is always the one room ("chronos") that
 * rides on documentElement's `data-vex-theme`, and the persisted
 * `themePreference` slot can hold nothing else (runtime logic in
 * uiStore/theme.ts; pre-paint twin in public/theme-boot.js). Everything else
 * here stays UI-only per skill §5
 * (domain/IPC data belongs in TanStack Query).
 */

import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import type { ReasoningEffort } from "@shared/schemas/chat.js";
import type { SessionModelPick } from "@shared/schemas/models.js";

export const MAX_RENDER_LOGS = 500;

/**
 * Theme runtime types + logic live in the same-named sibling module
 * (`uiStore/theme.ts`); re-exported so the store stays the single public
 * entry point. `theme` is the one room that rides on documentElement's
 * `data-vex-theme`; `themePreference` is the persisted slot, kept so an old
 * payload coerces, which can only hold that room.
 */
export type { VexTheme, VexThemePreference } from "./uiStore/theme.js";
export type { RuntimeMode } from "./uiStore/runtime-mode.js";

import {
  applyThemeToDocument,
  DEFAULT_THEME_PREFERENCE,
  VEX_THEME,
  type VexTheme,
  type VexThemePreference,
} from "./uiStore/theme.js";
import {
  clampBookWidth,
  clampSidebarWidth,
  clampStudioRailExplorerShare,
  DEFAULT_BOOK_WIDTH,
  DEFAULT_SIDEBAR_WIDTH,
  selectVexOpen,
  STUDIO_RAIL_EXPLORER_SHARE_DEFAULT,
  vexOpenPatch,
} from "./uiStore/layout.js";
import {
  EMPTY_ORDINAL_LEDGER,
  mergeUiState,
  migrateUiState,
  partializeUiState,
  type SessionOrdinalLedger,
} from "./uiStore/persistence.js";
import {
  DEFAULT_RUNTIME_MODE,
  transitionRuntimeMode,
  type LighterModeState,
  type RuntimeMode,
} from "./uiStore/runtime-mode.js";
import {
  forgetProjectFileTabs as dropProjectFileTabs,
  putProjectFileTabs,
  type PersistedFileTab,
  type StudioFileTabsByProject,
} from "./uiStore/studio-file-tabs.js";


export type {
  PersistedFileTab,
  PersistedProjectFileTabs,
  StudioFileTabsByProject,
} from "./uiStore/studio-file-tabs.js";

/**
 * Which mission/plan review dialog (if any) the DESK RULE header cluster
 * (`MissionRail`) should show. Lifted out of `MissionRail`'s local state so a
 * DIFFERENT component in a different tree branch — `MissionControls`' "Review
 * & accept contract" bar, mounted in the session body, not the header — can
 * open the same dialog `MissionRail` owns. UI-ephemeral, NOT persisted: a
 * relaunch always starts with no dialog open. The single enum value keeps
 * mission/plan mutual exclusion for free (setting one closes the other).
 */
export type ReviewModal = "none" | "mission" | "plan";

export type View =
  | "splash"
  | "systemCheck"
  | "runtimeMigration"
  | "runtimeBootstrap"
  | "migrations"
  | "wizard"
  | "unlock"
  | "appShell";

// Single-member since Decision C retired the reconfigure-wizard door —
// Settings now owns every back-edit form (export lives only there). The type
// and the openWizard(mode) plumbing survive so re-adding a launch mode later
// stays a one-line widening, not a re-wire.
export type WizardEntryMode = "setup";
export type UnlockReturnView = "wizard" | "appShell";
export type SessionModeFilter = "all" | "agent" | "mission";

/**
 * The shell-screen route contract lives in the same-named sibling module
 * (`uiStore/shell-route.ts`) and is re-exported here so this store stays the
 * single public entry point for every consumer's import.
 */
export type {
  NavDestination,
  ShellRoute,
  ShellRouteReturnTo,
  ShellRouteToken,
  ShellScreenOrigin,
  SettingsSection,
} from "./uiStore/shell-route.js";
export { RETURN_TO_SHELL, selectNavDestination } from "./uiStore/shell-route.js";
export { selectVexOpen, vexPageClass, type VexPageClass } from "./uiStore/layout.js";

import {
  navigationTarget,
  type NavDestination,
  type ShellRoute,
  type ShellScreenOrigin,
} from "./uiStore/shell-route.js";

/** The BOOK panel's two instruments. See `UiState.bookTab`. */
export type BookTab = "portfolio" | "board";

export interface UiLogEntry {
  readonly id: string;
  readonly level: "info" | "warn" | "error";
  readonly message: string;
  readonly ts: number;
}

/**
 * A first message — plus the reasoning effort SNAPSHOTTED at Send press, if
 * any — handed off from the welcome→create flow to the just-created
 * session's composer, which owns the actual `chat.submit` (and its success/
 * failure UX) so a failed first send is visible + recoverable, never lost.
 * `reasoningEffort` is REQUIRED-nullable: `null` is a DEFINITE omission (the
 * model capability hadn't resolved yet when Send was pressed, or the
 * eventual session turned out to be mission-mode — `SessionCreator` gates
 * that before `completeSessionCreate`), never "no opinion yet" — the
 * composer's hand-off never recomputes it.
 */
export interface CreateSessionInitialTurn {
  readonly message: string;
  readonly reasoningEffort: ReasoningEffort | null;
  /**
   * The welcome's model pick, snapshotted at Send like the effort: main
   * checks it when the chat is created and the first turn carries it. `null`
   * for the default, and always for a mission (missions keep their model);
   * absent means the same.
   */
  readonly model?: SessionModelPick | null;
}

export interface UiState {
  /** The shell room: H3 is dark only, so always "chronos". NOT persisted. */
  readonly theme: VexTheme;
  /** The persisted slot; every stored value coerces to the one room. */
  readonly themePreference: VexThemePreference;
  /**
   * Which shell the frame dispatches: the agent columns or the Studio ones.
   *
   * PERSISTED, with `activeProjectId`, as the LAST STUDIO LOCATION - the pair
   * the Studio welcome's own copy promises ("Studio is where you left it when
   * you come back"). Coerced to this closed union on every rehydrate, because
   * localStorage is untrusted; see `uiStore/persistence.ts` for the two-stage
   * validation and why the earlier "never persisted" decision was about the
   * merge that spread the whole payload rather than about the slot.
   */
  readonly runtimeMode: RuntimeMode;
  /** The Lighter desk's return point and remembered session. Ephemeral. */
  readonly lighterReturn: LighterModeState["lighterReturn"];
  readonly lighterSessionId: LighterModeState["lighterSessionId"];
  /**
   * Currently-selected Studio project. `null` means the Studio welcome screen.
   *
   * PERSISTED as a CANDIDATE only. It is coerced to a bounded string on
   * rehydrate and then confirmed against the settled project list by
   * `StudioCenter`'s stale-selection repair, which gives it up when the project
   * no longer exists - the same shape as VS Code validating a remembered
   * workspace path before opening it. `activeSessionId` stays ephemeral: a
   * session is not a location the welcome copy promises to restore.
   */
  readonly activeProjectId: string | null;
  /**
   * Legacy twin of `leftOpen`, kept in step by both setters: the sessions and
   * Studio sidebars and the Studio chord still read and write this name.
   */
  readonly sidebarOpen: boolean;
  /**
   * Whether the left sidebar is open (264, or 224 at the medium tier) or
   * closed to its 56px rail, from the medium tier up. Under it the narrow
   * override decides (`sidebarNarrowExpanded`). Persisted (v22, seeded from
   * `sidebarOpen`). docs/design/R3-MINIMAL.md section 2.
   */
  readonly leftOpen: boolean;
  /**
   * KIMM'S OPEN OR CLOSED CHOICE in chat, on approvals and in Studio
   * (docs/design/H3-DESKTOP.md sections 3.5 and 4.10; plan row S4-14): her
   * section open, or folded to its strip, in the column that stands there.
   * One remembered choice per profile, written by every control of hers (the
   * Vex key, her corner key, Cmd or Ctrl+Shift+B, the Settings switch) and by
   * nothing she does herself. Open by default: first launch opens her. It
   * REPLACES "Show avatar": v24 folded a stored `showAvatar: false` into it,
   * so someone who had hidden her avatar finds her section closed. Persisted
   * (v22, seeded from `bookOpen`). Read it through `selectVexOpen`, which
   * picks this or `vexOpenPages` by page class.
   */
  readonly vexOpenChat: boolean;
  /**
   * Whether Vex's sidebar is open on the table pages (Portfolio and its
   * subpages, Board, Settings). Hidden by default. Persisted (v22).
   */
  readonly vexOpenPages: boolean;
  /**
   * Whether Vex's sidebar (the desk chat) is open on the Lighter desk. Its
   * own slot, so the desk opening its chat never opens Vex on the table
   * pages. Hidden until the desk opens it; NOT persisted, like the desk mode
   * itself, which is entered and never resumed into.
   */
  readonly vexOpenLighter: boolean;
  /**
   * Her band under 1024 (docs/design/H3-DESKTOP.md section 1.10; VEX Cloud's
   * PD-12): closed on every visit, a press kept for the session only. NOT
   * persisted, so every launch starts it closed, and nothing narrow writes
   * `vexOpenChat` or `vexOpenPages`.
   */
  readonly vexOpenNarrow: boolean;
  /**
   * @deprecated R3's "Show avatar", retired by her section's open or closed
   * choice (`vexOpenChat`, plan row S4-14). v24 folded a stored `false` into
   * that choice and pinned this slot true, and nothing reads or writes it
   * now. It stays persisted and coerced this release (expand-only), so an
   * older build reading the payload finds her shown and her choice where it
   * was.
   */
  readonly showAvatar: boolean;
  /**
   * Whether the welcome shows Vex's hologram on her stage (true) or only her
   * coin (false): the welcome token's own choice, a "make room on this
   * screen" press. It never writes her section's choice (`vexOpenChat`) and
   * her choice never writes it. On by default. Persisted; a payload without
   * it hydrates to the default.
   */
  readonly welcomeVexShown: boolean;
  /**
   * Whether the user dismissed the welcome's "AI is now paid in VEX" notice
   * ("Not now"). A UI preference only: it hides the card and grants or
   * changes nothing about the provider. False by default. Persisted; a
   * payload without it hydrates to the default.
   */
  readonly vexInferenceNoticeDismissed: boolean;
  /**
   * Whether her first close has shown the way back (docs/design/H3-DESKTOP.md
   * section 3.5; plan row S4-15): the "Show Vex" hint and its keycaps under
   * the Vex key for 2.4 seconds, once per profile (Cloud: once per browser).
   * False until that first close; set as the hint shows, so no later close
   * in any window shows it again. Persisted; added without a version hop: a
   * payload that does not carry it hydrates to the default, not yet shown.
   */
  readonly kimmHintShown: boolean;
  /**
   * @deprecated The previous frame's left page drag width. The R3 sidebars
   * have fixed widths and the frame no longer reads it; it stays persisted
   * and coerced this release (expand-only).
   */
  readonly sidebarWidth: number;
  /** @deprecated The previous frame's BOOK drag width. See `sidebarWidth`. */
  readonly bookWidth: number;
  /**
   * The Lighter desk's drawer (Markets and sessions), opened from its title
   * cell. It was also R3's narrow-tier override that widened the chats
   * column; H3 never widens a track there (docs/design/H3-DESKTOP.md section
   * 4.12: the chats panel, the frame's own state), so the agent shell and
   * Studio no longer set it. NOT persisted.
   */
  readonly sidebarNarrowExpanded: boolean;
  /**
   * Legacy mirror of the last Vex show or hide (`vexOpenPatch`), and the slot
   * `vexOpenChat` was seeded from. The frame reads `selectVexOpen` instead.
   */
  readonly bookOpen: boolean;
  readonly currentView: View;
  /**
   * The Chronos Gate boot overlay (features/setup/ChronosGate). `true` from
   * first paint until the launch pipeline resolves and the gate has lifted
   * away, then dismissed for the rest of the process. NOT persisted.
   */
  readonly setupGateActive: boolean;
  /**
   * Bumped by the dev Setup Tour to replay the gate's cinematic prologue on
   * demand. It is the remount key for `ChronosGate` in App, which is what
   * makes a second click replay from the first frame rather than no-op.
   * Dev-only in practice (the tour is build-flag gated). NOT persisted.
   */
  readonly prologueReplayNonce: number;
  /**
   * The unlock-success page turn (features/setup/CurtainExit, mounted by
   * App): `true` from a successful unlock IPC until the right page has
   * arrived over the print, `currentView` has flipped to `unlockReturnView`
   * beneath it, and the turn has lifted away. No cancel path. NOT persisted.
   */
  readonly unlockCurtainActive: boolean;
  readonly wizardEntryMode: WizardEntryMode;
  readonly unlockReturnView: UnlockReturnView;
  readonly logBuffer: ReadonlyArray<UiLogEntry>;
  readonly sessionModeFilter: SessionModeFilter;
  /**
   * Currently-selected session in the app shell sidebar. `null` means
   * the welcome state is shown (no session opened yet). NOT persisted —
   * session selection is launch-ephemeral; domain data still lives in
   * TanStack Query.
   */
  readonly activeSessionId: string | null;
  /** See `ShellRoute`. NOT persisted (see partialize). */
  readonly shellRoute: ShellRoute;
  /**
   * @deprecated Dead compat keys: sibling test suites frozen by the
   * concurrent fix round still reset `{ shellScreen: "none",
   * shellScreenOrigin: null }` via `setState`. Typed to EXACTLY those reset
   * literals so any live (non-reset) use fails the compiler. Never read,
   * never set by the store itself — remove once the fix round lands and the
   * frozen suites migrate to `shellRoute`.
   */
  readonly shellScreen?: "none";
  /** @deprecated See `shellScreen` above. */
  readonly shellScreenOrigin?: null;
  /**
   * New-session modal state + the first message (+ snapshotted reasoning
   * effort) typed in the welcome composer that should seed creation. NOT
   * persisted (see partialize).
   */
  readonly createSessionOpen: boolean;
  readonly createSessionInitialTurn: CreateSessionInitialTurn | null;
  /**
   * A one-shot request to open the Lighter account-setup modal once the desk
   * has a live session. Set when a surface OUTSIDE the desk (the welcome
   * "Set up Lighter" button) enters Lighter mode with setup in mind; the desk
   * consumes and clears it as soon as `activeSessionId` is non-null. UI-only,
   * NOT persisted (see partialize), so it never survives a reload.
   */
  readonly lighterSetupRequested: boolean;
  /**
   * Signing-stroke state for the sidebar's New-session key: "signing"
   * while the create mutation is in flight (the ink loop runs), "signed"
   * for the one-shot success glint, then back to "idle" when the glint's
   * animationend fires. UI-only, NOT persisted (see partialize).
   */
  readonly signingState: "idle" | "signing" | "signed";
  /**
   * Per-session reasoning-effort choice for the composer's effort selector.
   * Absent key does NOT mean omission by itself: with a VISIBLE selector
   * (capability non-null, agent session) the submit always carries the
   * computed dynamic default (`selectDefaultReasoningEffort`); the field is
   * omitted only when the capability is null or the session is not
   * eligible (mission/unresolved). There is no store-level or engine-level
   * "medium" fallback. NOT persisted — launch-ephemeral by design (see
   * partialize), so a fresh launch re-derives from the model's default.
   */
  readonly reasoningEffortBySession: Readonly<Record<string, ReasoningEffort>>;
  /**
   * Per-session model pick from the composer's model menu (F06), PENDING
   * until the next send carries it on `chat.submit` (the engine persists it
   * then, and the session's model query reports it). Cleared after a
   * successful send. NOT persisted — launch-ephemeral, like the effort.
   */
  readonly modelPickBySession: Readonly<Record<string, SessionModelPick>>;
  /**
   * The welcome composer's model pick (no session yet to key it on), local
   * until a Send snapshots it into `createSessionInitialTurn`; cleared once a
   * created chat takes it. NOT persisted (see partialize).
   */
  readonly welcomeModelPick: SessionModelPick | null;
  /** See `ReviewModal`. NOT persisted — see partialize. */
  readonly reviewModal: ReviewModal;
  /**
   * Hide-dust display preference for the welcome Portfolio tab's token
   * lists (Balances card + All-assets screen): rows priced below the
   * sub-cent `MIN_DISPLAY_USD` threshold are hidden when true (unpriced
   * rows always stay visible — no price is not the same as zero value).
   * Defaults to TRUE — the owner's wallets collect priced-at-$0 Solana
   * spam airdrops, so dust is hidden out of the box. The All-assets screen
   * owns the only control; BalancesCard silently follows this preference.
   * Persisted (see partialize) — a relaunch keeps the user's choice.
   */
  readonly hideDustBalances: boolean;
  /**
   * OS-native turn-complete notifications (A34). TRUE by default; the
   * settings surface owns the toggle. Persisted (see partialize) and coerced
   * on every rehydrate - the payload is user-writable localStorage.
   */
  readonly notificationsEnabled: boolean;
  readonly terminalPasteWarning: boolean;
  readonly setTerminalPasteWarning: (value: boolean) => void;
  /**
   * User's custom order for the session-stage BOOK rail sections. `[]` means
   * "no custom order — use the default". Stored as an ID LIST, never component
   * references, so a renamed component cannot invalidate a saved layout, and an
   * unknown id from an older/newer build is simply dropped by
   * `resolveBookSectionOrder`. COSMETIC, so it stays in the renderer's persist
   * whitelist and never crosses IPC (this store's Zustand persist is the only
   * sanctioned renderer localStorage path — `check-build-artifacts.mjs`).
   */
  readonly bookSectionOrder: readonly string[];
  /**
   * User's custom order for the STUDIO rail's sections. The ids are the agent
   * rail's own (`book/section-order.ts`; owner parity decree 2026-09-04): the
   * Studio rail is the SAME rail projected to the sections that have a
   * project-scoped read (`book/studio-section-order.ts` derives that set from
   * `BOOK_SECTION_SCOPES`, inventing no id of its own).
   *
   * A SEPARATE key from `bookSectionOrder` on purpose: the two arrangements
   * are separate preferences over one vocabulary, so one shared key would make
   * a reorder on either rail rewrite the other, and the Studio resolver drops
   * the session-only ids the agent rail may hold. `[]` means "no custom order
   * - use the default". Same class as `bookSectionOrder`: COSMETIC, persisted
   * (v15), and coerced on every rehydrate because the payload is user-writable
   * localStorage.
   */
  readonly studioBookSectionOrder: readonly string[];
  /**
   * Which BOOK tab is selected: the portfolio instrument or the board.
   *
   * A RAIL PREFERENCE, in the same class as `bookOpen` and
   * `bookSectionOrder`: persisted, so the panel comes back the way the user
   * left it.
   *
   * NEVER WRITTEN PROGRAMMATICALLY. A newly composed board does not switch
   * the reader's panel out from under them; it lights the unseen dot in
   * `board-surface-store` and waits to be chosen. `setBookTab` exists for the
   * tab control and for nothing else.
   */
  readonly bookTab: BookTab;
  /**
   * The Studio rail's vertical split: the EXPLORER pane's share of the list
   * region, the PROJECTS list above it taking the rest.
   *
   * A LAYOUT PREFERENCE in the same class as `sidebarWidth`: the user sets it
   * by dragging the seam (or with the separator's arrow keys) and nothing else
   * writes it. In particular a temporary constraint - a short window, a
   * collapsed rail, a project with no files - never rewrites it, so the pane
   * comes back the size the user chose (rule 08, layout).
   */
  readonly studioRailExplorerShare: number;
  /**
   * THE OPEN FILE TABS, per project, so a relaunch reopens the files the user
   * left open.
   *
   * The terminal snapshot cannot hold them: it is the pty host's file, its
   * schema describes terminals, and its restore channel answers null for a
   * project with no live terminal - so a file-only workspace could never come
   * back through it. VS Code keeps editor state in workbench storage for the
   * same separation (`EditorPart.saveState`).
   *
   * Written by the workspace owner (`StudioWorkspaceController`) whenever the
   * file-tab list changes, debounced on the same timer as the terminal layout.
   * Read once per mount, AFTER the terminal restore has settled, and every path
   * in it is re-resolved through main before a tab exists. Bounds, refusals and
   * the security argument: `uiStore/studio-file-tabs.ts`.
   */
  readonly studioFileTabs: StudioFileTabsByProject;
  /**
   * The retired session ordinal ledger (the V10 left page's `(02)` numbers).
   * Nothing writes it any more; it is read back and persisted unchanged this
   * release so an older reader still finds it. Bounds and coercion:
   * `uiStore/persistence.ts`.
   */
  readonly sessionOrdinals: SessionOrdinalLedger;
  /** Legacy name of `setLeftOpen`: writes both slots. */
  readonly setSidebarOpen: (value: boolean) => void;
  /** Open or close the left sidebar from the medium tier up. */
  readonly setLeftOpen: (value: boolean) => void;
  /** @deprecated Legacy width write; clamps into the old sidebar range. */
  readonly setSidebarWidth: (px: number) => void;
  /** @deprecated Legacy width write; clamps into the old BOOK range. */
  readonly setBookWidth: (px: number) => void;
  readonly setSidebarNarrowExpanded: (value: boolean) => void;
  /**
   * Show or hide Vex on the current page: writes the page class's slot
   * (`vexOpenChat`, `vexOpenPages` or `vexOpenLighter`). Showing her also
   * clears the narrow override, so under the medium tier the left folds to
   * its rail.
   */
  readonly setVexOpen: (value: boolean) => void;
  /** Open (true) or close (false) her band under 1024, for the session only. */
  readonly setVexOpenNarrow: (value: boolean) => void;
  /** Legacy name of `setVexOpen`. */
  readonly setBookOpen: (value: boolean) => void;
  /** Flip the current page class's stored choice. */
  readonly toggleBook: () => void;
  /** Show (true) or hide (false) Vex's hologram on the welcome only. */
  readonly setWelcomeVexShown: (value: boolean) => void;
  /** Dismiss the welcome's Vex Inference notice (true), or bring it back. */
  readonly setVexInferenceNoticeDismissed: (value: boolean) => void;
  /** Record that her first close has shown the way back (true), or forget it. */
  readonly setKimmHintShown: (value: boolean) => void;
  /**
   * The left sidebar's nav: one press, one store change (see
   * `navigationTarget`). `origin` is the pressed row's rect, for the page's
   * expand-from-trigger entrance.
   */
  readonly navigate: (
    destination: NavDestination,
    origin?: ShellScreenOrigin | null,
  ) => void;
  readonly setSessionModeFilter: (value: SessionModeFilter) => void;
  readonly setCurrentView: (value: View) => void;
  /** One-way: the boot gate unmounts for the rest of the process. */
  readonly dismissSetupGate: () => void;
  /** Re-arm the boot gate and replay its full prologue (dev Setup Tour). */
  readonly replayPrologue: () => void;
  /** Arm the unlock-success curtain — called ONLY after the unlock IPC succeeds. */
  readonly beginUnlockCurtain: () => void;
  /** The curtain finished its reveal and unmounts. */
  readonly dismissUnlockCurtain: () => void;
  readonly openWizard: (mode: WizardEntryMode) => void;
  readonly openUnlock: (returnView: UnlockReturnView) => void;
  readonly setActiveSessionId: (value: string | null) => void;
  /**
   * Switch the shell between the agent columns and the Studio columns.
   *
   * A UI intent and nothing more (rule 08): it selects which surfaces mount and
   * grants no authority. Every privileged Studio operation is still checked by
   * its own handler in main.
   */
  readonly setRuntimeMode: (value: RuntimeMode) => void;
  /** Select a Studio project, or `null` for the Studio welcome screen. */
  readonly setActiveProjectId: (value: string | null) => void;
  /**
   * Replace the shell-screen route atomically — open a screen (with its
   * trigger-rect origin and any payload) or close with `{ kind: "none" }`.
   * The route union carries origin + payload per kind, so a screen and its
   * payload can never desync (there is nothing to clear separately).
   */
  readonly setShellRoute: (route: ShellRoute) => void;
  /**
   * Open the new-session modal, optionally seeding the first message and
   * the reasoning effort SNAPSHOTTED at Send press (welcome stage only — a
   * plain "New session" open from the sidebar passes neither).
   */
  readonly openCreateSession: (
    initialMessage?: string | null,
    reasoningEffort?: ReasoningEffort | null,
    model?: SessionModelPick | null,
  ) => void;
  /** Arm the one-shot Lighter setup-open request (see `lighterSetupRequested`). */
  readonly requestLighterSetup: () => void;
  /** Consume the one-shot Lighter setup-open request. */
  readonly clearLighterSetupRequest: () => void;
  /**
   * Close the modal — Cancel, Escape, or backdrop dismiss. Discards
   * `createSessionInitialTurn` too: an abandoned draft must never ride into
   * whichever session the operator opens next. Never called on the SUCCESS
   * path (see `completeSessionCreate`), which needs the turn to survive
   * into the new composer's hand-off.
   */
  readonly closeCreateSession: () => void;
  /**
   * Single atomic transition on a successful session create: installs the
   * MODE-GATED final reasoning effort into `createSessionInitialTurn`
   * (message unchanged; mission-mode callers pass `null` — mission turns
   * never carry the field), closes the modal, and activates the new
   * session — one `set()` so the newly-mounted composer never observes a
   * half-applied state. Does NOT seed `reasoningEffortBySession`: the
   * composer's own hand-off effect does that (the same place
   * `handleReasoningPick` writes it) once it actually consumes the turn.
   */
  readonly completeSessionCreate: (
    sessionId: string,
    reasoningEffort: ReasoningEffort | null,
    /** The MODE-GATED welcome pick (`null` for a mission); a non-null one clears `welcomeModelPick`. */
    model?: SessionModelPick | null,
  ) => void;
  /**
   * Consumed-once clear, called by the newly-created session's composer
   * after it reads `createSessionInitialTurn` and fires the hand-off submit.
   */
  readonly clearCreateSessionInitialTurn: () => void;
  readonly setSessionReasoningEffort: (
    sessionId: string,
    effort: ReasoningEffort,
  ) => void;
  readonly setSessionModelPick: (sessionId: string, pick: SessionModelPick) => void;
  readonly clearSessionModelPick: (sessionId: string) => void;
  readonly setWelcomeModelPick: (pick: SessionModelPick | null) => void;
  readonly setSigningState: (value: "idle" | "signing" | "signed") => void;
  readonly setReviewModal: (value: ReviewModal) => void;
  readonly setHideDustBalances: (value: boolean) => void;
  readonly setNotificationsEnabled: (value: boolean) => void;
  readonly setBookSectionOrder: (order: readonly string[]) => void;
  /** The Studio rail's own order. See `studioBookSectionOrder`. */
  readonly setStudioBookSectionOrder: (order: readonly string[]) => void;
  /** User-driven only: the tab control calls this and nothing else does. */
  readonly setBookTab: (tab: BookTab) => void;
  /** Live drag write: clamps into the rail split's contract range. */
  readonly setStudioRailExplorerShare: (share: number) => void;
  /**
   * Record one project's open file tabs, stamping the LRU's clock.
   *
   * An EMPTY list forgets the project, which is what a strip with no files
   * means. The per-project and per-record bounds are enforced here rather than
   * by the caller, so no writer can grow this slot past them.
   */
  readonly setProjectFileTabs: (
    projectId: string,
    tabs: readonly PersistedFileTab[],
  ) => void;
  /**
   * Forget one project's file tabs. Called when the project is DELETED: its
   * paths name nothing any more, and keeping them would spend an LRU slot on a
   * project Vex has told the user is gone.
   */
  readonly forgetProjectFileTabs: (projectId: string) => void;
  readonly appendLog: (entry: UiLogEntry) => void;
  readonly clearLogs: () => void;
}

/**
 * One runtime mode change, shared by `setRuntimeMode` and `navigate`. Leaving
 * the desk drops any unconsumed Lighter setup request, so it can never fire on
 * a later, unrelated desk entry.
 */
function runtimeModePatch(state: UiState, next: RuntimeMode): Partial<UiState> {
  const patch = transitionRuntimeMode(state, next);
  return state.runtimeMode === "lighter" && next !== "lighter"
    ? { ...patch, lighterSetupRequested: false }
    : patch;
}

export const useUiStore = create<UiState>()(
  persist(
    (set) => ({
      theme: VEX_THEME,
      themePreference: DEFAULT_THEME_PREFERENCE,
      runtimeMode: DEFAULT_RUNTIME_MODE,
      lighterReturn: null,
      lighterSessionId: null,
      sidebarOpen: true,
      leftOpen: true,
      vexOpenChat: true,
      vexOpenPages: false,
      vexOpenLighter: false,
      vexOpenNarrow: false,
      showAvatar: true,
      welcomeVexShown: true,
      vexInferenceNoticeDismissed: false,
      kimmHintShown: false,
      sidebarWidth: DEFAULT_SIDEBAR_WIDTH,
      bookWidth: DEFAULT_BOOK_WIDTH,
      sidebarNarrowExpanded: false,
      bookOpen: true,
      currentView: "splash",
      setupGateActive: true,
      prologueReplayNonce: 0,
      unlockCurtainActive: false,
      wizardEntryMode: "setup",
      unlockReturnView: "appShell",
      logBuffer: [],
      sessionModeFilter: "all",
      activeSessionId: null,
      activeProjectId: null,
      shellRoute: { kind: "none" },
      createSessionOpen: false,
      createSessionInitialTurn: null,
      lighterSetupRequested: false,
      signingState: "idle",
      reasoningEffortBySession: {},
      modelPickBySession: {},
      welcomeModelPick: null,
      reviewModal: "none",
      hideDustBalances: true,
      notificationsEnabled: true,
      terminalPasteWarning: true,
      setTerminalPasteWarning: (terminalPasteWarning) => set({ terminalPasteWarning }),
      bookSectionOrder: [],
      studioBookSectionOrder: [],
      bookTab: "portfolio",
      studioRailExplorerShare: STUDIO_RAIL_EXPLORER_SHARE_DEFAULT,
      studioFileTabs: {},
      sessionOrdinals: EMPTY_ORDINAL_LEDGER,
      setSidebarOpen: (value) => set({ sidebarOpen: value, leftOpen: value }),
      setLeftOpen: (value) => set({ sidebarOpen: value, leftOpen: value }),
      setSidebarWidth: (px) => set({ sidebarWidth: clampSidebarWidth(px) }),
      setBookWidth: (px) => set({ bookWidth: clampBookWidth(px) }),
      setSidebarNarrowExpanded: (sidebarNarrowExpanded) =>
        set({ sidebarNarrowExpanded }),
      setVexOpen: (value) => set((state) => vexOpenPatch(state, value)),
      setVexOpenNarrow: (vexOpenNarrow) => set({ vexOpenNarrow }),
      setBookOpen: (value) => set((state) => vexOpenPatch(state, value)),
      toggleBook: () =>
        set((state) => vexOpenPatch(state, !selectVexOpen(state))),
      setWelcomeVexShown: (welcomeVexShown) => set({ welcomeVexShown }),
      setKimmHintShown: (kimmHintShown) => set({ kimmHintShown }),
      setVexInferenceNoticeDismissed: (vexInferenceNoticeDismissed) =>
        set({ vexInferenceNoticeDismissed }),
      navigate: (destination, origin = null) =>
        set((state) => {
          const target = navigationTarget(destination, state.sessionModeFilter, origin);
          return {
            ...(target.mode === null ? {} : runtimeModePatch(state, target.mode)),
            shellRoute: target.route,
            sessionModeFilter: target.sessionModeFilter,
          };
        }),
      setSessionModeFilter: (sessionModeFilter) => set({ sessionModeFilter }),
      setCurrentView: (currentView) => set({ currentView }),
      dismissSetupGate: () => set({ setupGateActive: false }),
      replayPrologue: () =>
        set((state) => ({
          setupGateActive: true,
          prologueReplayNonce: state.prologueReplayNonce + 1,
        })),
      beginUnlockCurtain: () => set({ unlockCurtainActive: true }),
      dismissUnlockCurtain: () => set({ unlockCurtainActive: false }),
      openWizard: (wizardEntryMode) =>
        set({ currentView: "wizard", wizardEntryMode }),
      openUnlock: (unlockReturnView) =>
        set({ currentView: "unlock", unlockReturnView }),
      setActiveSessionId: (activeSessionId) => set({ activeSessionId }),
      setRuntimeMode: (runtimeMode) =>
        set((state) => runtimeModePatch(state, runtimeMode)),
      setActiveProjectId: (activeProjectId) => set({ activeProjectId }),
      setShellRoute: (shellRoute) => set({ shellRoute }),
      openCreateSession: (initialMessage = null, reasoningEffort = null, model = null) => {
        const trimmed =
          typeof initialMessage === "string" ? initialMessage.trim() : "";
        set({
          createSessionOpen: true,
          createSessionInitialTurn:
            trimmed.length > 0
              ? { message: trimmed, reasoningEffort, ...(model !== null && { model }) }
              : null,
        });
      },
      closeCreateSession: () =>
        set({ createSessionOpen: false, createSessionInitialTurn: null }),
      requestLighterSetup: () => set({ lighterSetupRequested: true }),
      clearLighterSetupRequest: () => set({ lighterSetupRequested: false }),
      completeSessionCreate: (sessionId, reasoningEffort, model = null) =>
        set((state) => ({
          activeSessionId: sessionId,
          createSessionOpen: false,
          createSessionInitialTurn:
            state.createSessionInitialTurn !== null
              ? {
                  message: state.createSessionInitialTurn.message,
                  reasoningEffort,
                  ...(model !== null && { model }),
                }
              : null,
          // The new chat took the welcome's pick: the next welcome starts on the default.
          ...(model !== null && { welcomeModelPick: null }),
        })),
      clearCreateSessionInitialTurn: () =>
        set({ createSessionInitialTurn: null }),
      setSessionReasoningEffort: (sessionId, effort) =>
        set((state) => ({
          reasoningEffortBySession: {
            ...state.reasoningEffortBySession,
            [sessionId]: effort,
          },
        })),
      setSessionModelPick: (sessionId, pick) =>
        set((state) => ({
          modelPickBySession: { ...state.modelPickBySession, [sessionId]: pick },
        })),
      clearSessionModelPick: (sessionId) =>
        set((state) => {
          if (!(sessionId in state.modelPickBySession)) return state;
          const { [sessionId]: _cleared, ...rest } = state.modelPickBySession;
          return { modelPickBySession: rest };
        }),
      setWelcomeModelPick: (welcomeModelPick) => set({ welcomeModelPick }),
      setSigningState: (signingState) => set({ signingState }),
      setReviewModal: (reviewModal) => set({ reviewModal }),
      setHideDustBalances: (hideDustBalances) => set({ hideDustBalances }),
      setNotificationsEnabled: (notificationsEnabled) => set({ notificationsEnabled }),
      setBookSectionOrder: (bookSectionOrder) => set({ bookSectionOrder }),
      setStudioBookSectionOrder: (studioBookSectionOrder) =>
        set({ studioBookSectionOrder }),
      setBookTab: (bookTab) => set({ bookTab }),
      setStudioRailExplorerShare: (share) =>
        set({ studioRailExplorerShare: clampStudioRailExplorerShare(share) }),
      setProjectFileTabs: (projectId, tabs) =>
        set((state) => ({
          studioFileTabs: putProjectFileTabs(
            state.studioFileTabs,
            projectId,
            tabs,
            Date.now(),
          ),
        })),
      forgetProjectFileTabs: (projectId) =>
        set((state) => ({
          studioFileTabs: dropProjectFileTabs(state.studioFileTabs, projectId),
        })),
      appendLog: (entry) =>
        set((state) => ({
          logBuffer: [...state.logBuffer, entry].slice(-MAX_RENDER_LOGS),
        })),
      clearLogs: () => set({ logBuffer: [] }),
    }),
    {
      name: "vex-ui",
      version: 24,
      // Re-stamp the document root once the store has rehydrated. There is
      // one room, so this only repeats what theme-boot.js stamped pre-paint;
      // it stays so nothing a payload carries can leave another value on
      // <html>.
      onRehydrateStorage: () => (state) => {
        if (state !== undefined) applyThemeToDocument(state.theme);
      },
      storage: createJSONStorage(() => localStorage),
      // Whitelist + migrations + rehydrate coercion live in
      // uiStore/persistence.ts (same-named sibling folder).
      partialize: partializeUiState,
      migrate: migrateUiState,
      merge: mergeUiState,
    }
  )
);

// Stamp the document root once at load, the same room theme-boot.js painted
// pre-bundle. No OS scheme listener: H3 is dark only, so a light OS changes
// nothing. A no-op without a DOM (tests).
applyThemeToDocument(useUiStore.getState().theme);
