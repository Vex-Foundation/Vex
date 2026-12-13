/**
 * uiStore persistence: the partialize whitelist, expand-only version
 * migrations, and the every-rehydrate merge coercion for the user-writable
 * localStorage payload. Every whitelisted key is coerced on the way in - being
 * on the whitelist makes a key persistable, not trustworthy. Extracted from uiStore.ts so the store file stays a
 * readable slot registry.
 */

import type { BookTab, UiState } from "../uiStore.js";
import { coerceThemePreference, VEX_THEME, type VexTheme } from "./theme.js";
import { DEFAULT_RUNTIME_MODE } from "./runtime-mode.js";
import {
  coerceBooleanPreference,
  coerceBookWidth,
  coerceSidebarWidth,
  coerceStudioRailExplorerShare,
  STUDIO_RAIL_EXPLORER_SHARE_DEFAULT,
} from "./layout.js";
import { coerceStudioFileTabs } from "./studio-file-tabs.js";

/**
 * THE RETIRED SESSION ORDINAL LEDGER (v21): the `(02)` numbers the V10 left
 * page printed beside each session. R3 lists sessions by name, so nothing
 * assigns or reads an ordinal any more and the store has no setter for it.
 * The key stays on the whitelist this release (expand-only, as v22 left
 * `bookWidth` and `bookTab`): a stored ledger is coerced on the way in and
 * written back unchanged, so an older reader still finds it.
 */
export interface SessionOrdinalLedger {
  readonly next: number;
  readonly byId: Readonly<Record<string, number>>;
}

export const EMPTY_ORDINAL_LEDGER: SessionOrdinalLedger = { next: 1, byId: {} };

/** The ledger's bounds, as v21 wrote them: at most 5000 ids of at most 64 characters. */
const ORDINAL_LEDGER_MAX = 5000;
const ORDINAL_ID_MAX_LENGTH = 64;

/** Off-shape, over-long or inconsistent payloads degrade to the empty ledger. */
export function coerceSessionOrdinals(value: unknown): SessionOrdinalLedger {
  if (typeof value !== "object" || value === null) return EMPTY_ORDINAL_LEDGER;
  const next: unknown = Reflect.get(value, "next");
  const byId: unknown = Reflect.get(value, "byId");
  if (typeof next !== "number" || !Number.isInteger(next) || next < 1) {
    return EMPTY_ORDINAL_LEDGER;
  }
  if (typeof byId !== "object" || byId === null || Array.isArray(byId)) {
    return EMPTY_ORDINAL_LEDGER;
  }
  const entries = Object.entries(byId);
  if (entries.length > ORDINAL_LEDGER_MAX) return EMPTY_ORDINAL_LEDGER;
  const clean: Record<string, number> = {};
  for (const [id, n] of entries) {
    if (
      id.length === 0 ||
      id.length > ORDINAL_ID_MAX_LENGTH ||
      typeof n !== "number" ||
      !Number.isInteger(n) ||
      n < 1 ||
      n >= next
    ) {
      return EMPTY_ORDINAL_LEDGER;
    }
    clean[id] = n;
  }
  return { next, byId: clean };
}

/** Hard bounds on the persisted BOOK rail order (user-writable localStorage). */
const MAX_BOOK_SECTION_ENTRIES = 32;
const MAX_BOOK_SECTION_ID_LENGTH = 32;
/** Hard bound on the persisted Studio project id, as the schemas bound it. */
const MAX_PROJECT_ID_LENGTH = 64;

/**
 * THE persisted-field list. One source of truth for BOTH directions.
 *
 * `partializeUiState` writes exactly these keys and `mergeUiState` reads
 * exactly these keys, so the two cannot drift. Before this list existed the
 * merge spread the whole user-writable payload over the live state, which meant
 * a hand-edited `vex-ui` object could inject ANY slot the store declares -
 * `runtimeMode`, `activeProjectId`, `currentView`, `activeSessionId` - and the
 * store would rehydrate straight into it. localStorage is untrusted input, and
 * a write-side whitelist alone never made the read side safe.
 *
 * Adding a slot here is the ONLY way to make it persist. A slot that is absent
 * is ephemeral in both directions by construction.
 *
 * ## `runtimeMode` is NOT on the list: every launch opens the Agent shell
 *
 * Owner decision, 2026-12-13: a relaunch always opens the normal chat screen
 * with the full sidebar, never Studio. An older payload that still carries
 * `runtimeMode` is ignored. `activeProjectId` stays, so switching to Studio
 * lands on the last project.
 *
 * ## `activeProjectId` IS on the list, and why that is safe
 *
 * It used to be the named example above of what must never come back from
 * storage, and the reason was correct as stated: the merge used to spread the
 * whole payload, so ANY slot could be injected into, unvalidated. That is what
 * the whitelist plus the per-key coercion below answers. The project id is
 * Studio's last location, used when the person switches to Studio.
 *
 * It is validated rather than trusted, in two stages:
 *
 *  - here, on the way in: the id is narrowed to a bounded plain string
 *    (`coerceActiveProjectId`). Nothing else can reach the slot.
 *  - and by EXISTENCE, in `StudioCenter`'s stale-selection repair, which runs
 *    against a SETTLED project list and gives up a selection naming a project
 *    that is not in it. So a hand-written or stale id opens nothing: Studio
 *    falls back to the welcome, in Studio mode, with the recents.
 *
 * That two-stage shape is VS Code's own window restore rather than an
 * invention: the last workspace path is stored, and
 * `workspacesHistoryMainService` validates every remembered entry against the
 * filesystem before it is offered or opened. A remembered location is a HINT
 * that must survive being wrong; it is never an authority, and it grants
 * nothing - opening a project goes through the same IPC, the same capability
 * checks and the same main-side validation as a click on the rail.
 */
export const PERSISTED_UI_KEYS = [
  "activeProjectId",
  "themePreference",
  "sidebarOpen",
  "bookOpen",
  "sidebarWidth",
  "bookWidth",
  "hideDustBalances",
  "notificationsEnabled",
  "terminalPasteWarning",
  "bookSectionOrder",
  "studioBookSectionOrder",
  "bookTab",
  "studioRailExplorerShare",
  "studioFileTabs",
  "sessionOrdinals",
  "leftOpen",
  "vexOpenChat",
  "vexOpenPages",
  "showAvatar",
  "welcomeVexShown",
  "vexInferenceNoticeDismissed",
  "kimmHintShown",
] as const satisfies readonly (keyof UiState)[];

export type PersistedUiKey = (typeof PERSISTED_UI_KEYS)[number];

export function partializeUiState(state: UiState): Record<string, unknown> {
  const payload: Record<string, unknown> = {};
  for (const key of PERSISTED_UI_KEYS) payload[key] = state[key];
  return payload;
}

/**
 * A persisted rail SECTION ORDER, coerced from user-writable storage.
 *
 * HARD BOUND on both the list and each entry so a hand-written payload cannot
 * make a resolver walk an unbounded array. Anything off-shape degrades to []
 * - the default order, never a crash and never a blank rail. Both rails
 * (`bookSectionOrder`, `studioBookSectionOrder`) read through this one
 * function so their bounds cannot drift.
 */
function coerceSectionOrder(value: unknown): readonly string[] {
  if (!Array.isArray(value)) return [];
  if (value.length > MAX_BOOK_SECTION_ENTRIES) return [];
  const entries: string[] = [];
  for (const entry of value) {
    if (
      typeof entry !== "string" ||
      entry.length === 0 ||
      entry.length > MAX_BOOK_SECTION_ID_LENGTH
    ) {
      return [];
    }
    entries.push(entry);
  }
  return entries;
}

/**
 * THE LAST STUDIO PROJECT, coerced from user-writable storage.
 *
 * Bounded exactly as every project id is bounded at the process boundary
 * (`z.string().min(1).max(64)` in the projects and terminal schemas), so a
 * payload cannot make a downstream reader carry an unbounded string. Anything
 * that is not such a string - a number, an object, an empty or over-long
 * string, an absent key - degrades to `null`, which is the welcome screen.
 *
 * A value that PASSES here is still only a candidate: `StudioCenter` drops it
 * when the settled project list does not contain it. See the whitelist note.
 */
export function coerceActiveProjectId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  if (value.length === 0 || value.length > MAX_PROJECT_ID_LENGTH) return null;
  return value;
}

/**
 * The BOOK's selected tab, coerced from user-writable storage.
 *
 * Anything that is not exactly `"board"` degrades to `"portfolio"`, the
 * default a fresh install gets.
 */
export function coerceBookTab(value: unknown): BookTab {
  return value === "board" ? "board" : "portfolio";
}

// Expand-only migrations, oldest first:
//   v2: BOOK now opens by default — force it open once on upgrade from v1
//       so existing installs pick up the new default (later toggles
//       persist normally).
//   v3: `theme` added — seed the then-default so a pre-theme install
//       hydrates into a defined value, not `undefined`.
//   v4: `hlFavorites` added, then removed by the Hyperliquid deletion: a
//       leftover key in an old payload is simply ignored by merge below.
//   v5: Chronos rebrand — the retired `vex`/`robinhood` theme pair collapses
//       to `chronos` (the merge coercion also enforces this on rehydrate).
//   v6: `hideDustBalances` added (Portfolio tab dust filter) — seed TRUE,
//       the same default a fresh install gets.
//   v7: `prologueVersion` added (gate-prologue play policy), later removed
//       in v12 — an old payload's key is dropped there.
//   v8: `bookSectionOrder` added (BOOK rail drag-to-reorder) — seed [].
//   v9: `theme` became `themePreference` — seed through the coercion.
//   v10: `sidebarWidth`/`bookWidth` added (shell column drag) — seed the
//       contract defaults so an upgrading install hydrates into defined
//       widths, not `undefined`.
//   v11: `notificationsEnabled` added (A34 native turn notification) - seed
//       TRUE, the same default a fresh install gets.
//   v12: `prologueVersion` removed (the gate-prologue play policy retired
//       with the orb cluster) - drop the stale key from old payloads.
//   v13: the default preference became `system` (ratified 2026-08-21 - with
//       no explicit choice every screen follows the OS). This is a ONE-TIME
//       re-default of the SEEDED value: `chronos` was not a choice on most
//       installs, it was the old default written by the v5/v9 hops and by
//       the store's own initial state, and there is no record separating
//       the two. A user who deliberately wants chronos re-picks it in
//       Settings; that choice persists and v13 never runs again. An
//       explicit `celeris` or `system` is left untouched.
//   v14: `bookTab` added (the BOOK's Portfolio | Board tabs) - seed
//       `portfolio`, the same default a fresh install gets. The tab is a rail
//       preference like `bookOpen`: the user picks it, and nothing in the
//       product ever writes it programmatically.
//   v15: `studioBookSectionOrder` added (the Studio rail's OWN section order).
//       It cannot share `bookSectionOrder`'s key: the two registries have
//       different id sets, so each rail's resolver would drop the other's
//       ids. Seed [] - the same "no custom order, use the default" a fresh
//       install gets. Expand-only like every hop above: an older payload
//       gains the key, nothing is rewritten.
//   v17: `activeProjectId` added - Studio's last project, so switching to
//       Studio lands on the project the user left open. The hop used to seed
//       `runtimeMode` too; the mode left the whitelist on 2026-12-13 (every
//       launch opens the Agent shell), so the hop seeds the id alone and a
//       `runtimeMode` an older payload still carries is ignored by the merge.
//       Expand-only like every hop above: an older payload gains the key
//       seeded with the value a fresh install has (no project), and nothing
//       already stored is rewritten. A reader from before this hop simply
//       ignores a key it does not whitelist.
//   v18: `studioFileTabs` added - the OPEN FILE TABS' own persisted home, per
//       project. The terminal snapshot deliberately carries no file tab
//       (`toPersistedLayout`) and its restore channel answers null for a
//       project with no live terminal, so a file-only workspace could never
//       come back through it; VS Code keeps editor state in workbench storage
//       for the same reason. Seed `{}` - no remembered tabs, which is what a
//       fresh install has. Expand-only like every hop above, and a reader from
//       before it simply ignores a key it does not whitelist.
//   v19: the BOOK rail's `trench` section id RENAMED to `launchpads`. Migration
//       108 retired Trench Express; the card it names is the image locker plus
//       the launch action, which survives on pools.fun. The stored arrays are
//       rewritten rather than left to `resolveBookSectionOrder`'s
//       drop-unrecognised rule, which would have silently discarded the user's
//       own arrangement of a card that is still there. The FIRST hop that
//       rewrites rather than seeds, which is why it is spelled out.
//   v21: `sessionOrdinals` added - the left page's stable `(02)` ledger, which
//       used to keep its own localStorage key. Seed the empty ledger; it
//       re-seeds from the session list. Expand-only like every hop above.
//   v22: the R3 frame's four slots added (docs/design/R3-MINIMAL.md section
//       2): `leftOpen` seeded from `sidebarOpen`, `vexOpenChat` seeded from
//       `bookOpen` (the BOOK was the right column the user opened or
//       closed), `vexOpenPages` false (Vex is hidden by default on the table
//       pages) and `showAvatar` true. Expand-only: `bookWidth`, `bookTab`,
//       `sidebarWidth` and `sessionOrdinals` stop being read by the frame
//       but stay in the payload this release, untouched.
//   v16: `studioRailExplorerShare` added (the Studio rail's vertical split
//       between the PROJECTS list and the EXPLORER pane, which used to be a
//       fixed 256px box). Seed the default so an upgrading install hydrates
//       into a defined share rather than `undefined`.
//   v23: H3 is DARK ONLY (the H3 revamp plan, decision 6, 2026-11-03).
//       Celeris and the `system` choice retired, so every stored
//       `themePreference` - `celeris`, `system`, `chronos` or anything else -
//       is REWRITTEN to `chronos`, and a stale pre-v9 `theme` key goes with
//       the choice it held. The rewrite, not only the merge's coercion, is
//       what keeps a downgrade honest: an older release reading this payload
//       finds dark rather than the light room it no longer ships here. The
//       second hop that rewrites rather than seeds (after v19).
//   v24: Kimm's open or closed choice REPLACES "Show avatar"
//       (docs/design/H3-DESKTOP.md section 3.5; plan row S4-14). In a chat
//       her section is open or folded to its strip on one choice,
//       `vexOpenChat`; R3's separate avatar switch has nothing left to hide.
//       So a stored `showAvatar: false` folds INTO the choice (closed: the
//       person had hidden her figure, and keeps it hidden), and `showAvatar`
//       is pinned true, the value under which an older build reads the
//       choice alone. A missing or off-shape slot counts as its default
//       (open, shown), so the hop never closes her on a guess. The third hop
//       that rewrites rather than seeds.
export function migrateUiState(persisted: unknown, version: number): unknown {
  if (persisted === null || typeof persisted !== "object") {
    return persisted;
  }
  let next = persisted as Record<string, unknown>;
  if (version < 2) next = { ...next, bookOpen: true };
  if (version < 5) next = { ...next, theme: "chronos" };
  if (version < 6 && !("hideDustBalances" in next)) {
    next = { ...next, hideDustBalances: true };
  }
  if (version < 8 && !("bookSectionOrder" in next)) {
    next = { ...next, bookSectionOrder: [] };
  }
  if (version < 9) {
    next = { ...next, themePreference: coerceThemePreference(next["theme"]) };
  }
  if (version < 10) {
    next = {
      ...next,
      sidebarWidth: coerceSidebarWidth(next["sidebarWidth"]),
      bookWidth: coerceBookWidth(next["bookWidth"]),
    };
  }
  if (version < 11 && !("notificationsEnabled" in next)) {
    next = { ...next, notificationsEnabled: true };
  }
  if (version < 12 && "prologueVersion" in next) {
    const { prologueVersion: _dropped, ...rest } = next;
    next = rest;
  }
  if (version < 13 && next["themePreference"] === "chronos") {
    next = { ...next, themePreference: "system" };
  }
  if (version < 14 && !("bookTab" in next)) {
    next = { ...next, bookTab: "portfolio" };
  }
  if (version < 15 && !("studioBookSectionOrder" in next)) {
    next = { ...next, studioBookSectionOrder: [] };
  }
  if (version < 16 && !("studioRailExplorerShare" in next)) {
    next = {
      ...next,
      studioRailExplorerShare: STUDIO_RAIL_EXPLORER_SHARE_DEFAULT,
    };
  }
  if (version < 17 && !("activeProjectId" in next)) {
    next = { ...next, activeProjectId: null };
  }
  if (version < 18 && !("studioFileTabs" in next)) {
    next = { ...next, studioFileTabs: {} };
  }
  if (version < 19) {
    next = {
      ...next,
      bookSectionOrder: renameRetiredTrenchSection(next["bookSectionOrder"]),
      studioBookSectionOrder: renameRetiredTrenchSection(
        next["studioBookSectionOrder"],
      ),
    };
  }
  if (version < 20 && !("terminalPasteWarning" in next)) {
    next = { ...next, terminalPasteWarning: true };
  }
  if (version < 21 && !("sessionOrdinals" in next)) {
    next = { ...next, sessionOrdinals: EMPTY_ORDINAL_LEDGER };
  }
  if (version < 22) next = seedR3FrameSlots(next);
  if (version < 23) {
    const { theme: _retired, ...rest } = next;
    next = { ...rest, themePreference: VEX_THEME };
  }
  if (version < 24) next = foldShowAvatarIntoKimmChoice(next);
  return next;
}

/**
 * v24's fold: her choice stays open only if both the stored choice and the
 * retired avatar switch said shown; the switch is then pinned true.
 */
function foldShowAvatarIntoKimmChoice(stored: Record<string, unknown>): Record<string, unknown> {
  const open = coerceBooleanPreference(stored["vexOpenChat"], true);
  const shown = coerceBooleanPreference(stored["showAvatar"], true);
  return { ...stored, vexOpenChat: open && shown, showAvatar: true };
}

/**
 * v22's seeds: each slot is added only when the payload does not carry it, so
 * the hop never rewrites a stored value, old keys included.
 */
function seedR3FrameSlots(stored: Record<string, unknown>): Record<string, unknown> {
  const next = { ...stored };
  if (!("leftOpen" in next)) {
    next["leftOpen"] = coerceBooleanPreference(next["sidebarOpen"], true);
  }
  if (!("vexOpenChat" in next)) {
    next["vexOpenChat"] = coerceBooleanPreference(next["bookOpen"], true);
  }
  if (!("vexOpenPages" in next)) next["vexOpenPages"] = false;
  if (!("showAvatar" in next)) next["showAvatar"] = true;
  return next;
}

/**
 * v19's rename, applied to one stored order.
 *
 * A RENAME, not a drop. `resolveBookSectionOrder` discards ids it does not
 * recognise, so leaving `"trench"` in a stored array would silently delete that
 * user's arrangement of the card - the card itself did not go anywhere, only
 * its name did. A non-array or a non-string member degrades to being left
 * alone here and is coerced by `coerceSectionOrder` on the way in, so this hop
 * never has to be the input validator as well.
 */
function renameRetiredTrenchSection(stored: unknown): unknown {
  if (!Array.isArray(stored)) return stored;
  return stored.map((id) => (id === "trench" ? "launchpads" : id));
}

// localStorage is user-writable (untrusted input), and `migrate` only runs on
// version hops — a hand-edited current-version payload skips it. Coerce on
// EVERY rehydrate: any off-shape value degrades to its default instead of
// reaching the DOM or the solver.
export function mergeUiState(persisted: unknown, current: UiState): UiState {
  const incoming =
    persisted !== null && typeof persisted === "object"
      ? (persisted as Partial<UiState>)
      : undefined;
  // Dark only: whatever the slot holds lands on the one room, and the room
  // is never read from storage at all.
  const themePreference = coerceThemePreference(incoming?.themePreference);
  const theme: VexTheme = VEX_THEME;
  // Anything non-boolean degrades to the TRUE default, never a crash or a
  // stray non-boolean reaching the checkbox's `checked` prop.
  const hideDustBalances: boolean =
    typeof incoming?.hideDustBalances === "boolean"
      ? incoming.hideDustBalances
      : true;
  // Same TRUE-default coercion as dust: a hand-edited non-boolean can never
  // reach the notify call path.
  const notificationsEnabled: boolean =
    typeof incoming?.notificationsEnabled === "boolean"
      ? incoming.notificationsEnabled
      : true;
  // The two RAIL booleans came back through the whitelist RAW: `sidebarOpen`
  // and `bookOpen` are declared persisted keys, so a hand-edited `"yes"` used
  // to land straight in the slot and reach the column solver and the rails'
  // `hidden`/width props as a non-boolean. Same coercion as dust above, with
  // the STORE-CONSTRUCTED default as the fallback rather than a literal, so
  // this file never becomes a second place the shell's opening state is
  // declared.
  const sidebarOpen: boolean =
    typeof incoming?.sidebarOpen === "boolean"
      ? incoming.sidebarOpen
      : current.sidebarOpen;
  const bookOpen: boolean =
    typeof incoming?.bookOpen === "boolean" ? incoming.bookOpen : current.bookOpen;
  const bookSectionOrder = coerceSectionOrder(incoming?.bookSectionOrder);
  // The Studio rail's order is the SAME class of untrusted payload, under the
  // same bounds, coerced through the same reader.
  const studioBookSectionOrder = coerceSectionOrder(
    incoming?.studioBookSectionOrder,
  );
  // The whitelist REPLACES the old `...incoming` spread. Only a declared
  // persisted key can come back from storage; everything else keeps the value
  // the store was constructed with, so an injected `runtimeMode` or
  // `currentView` in a hand-edited payload is dropped rather than merged.
  const restored: Record<string, unknown> = {};
  for (const key of PERSISTED_UI_KEYS) {
    if (incoming !== undefined && key in incoming) restored[key] = incoming[key];
  }
  return {
    ...current,
    ...(restored as Partial<UiState>),
    theme,
    themePreference,
    sidebarOpen,
    bookOpen,
    hideDustBalances,
    notificationsEnabled,
    terminalPasteWarning: incoming?.terminalPasteWarning !== false,
    bookSectionOrder,
    studioBookSectionOrder,
    bookTab: coerceBookTab(incoming?.bookTab),
    // Every launch opens the Agent shell (owner decision, 2026-12-13): the
    // mode is never restored, whatever an older payload still carries.
    // Studio keeps its last project, narrowed here before it reaches the
    // centre's selection; see the whitelist note: the id is a candidate and
    // is confirmed against the settled project list by `StudioCenter` before
    // anything is opened.
    runtimeMode: DEFAULT_RUNTIME_MODE,
    activeProjectId: coerceActiveProjectId(incoming?.activeProjectId),
    sidebarWidth: coerceSidebarWidth(incoming?.sidebarWidth),
    bookWidth: coerceBookWidth(incoming?.bookWidth),
    studioRailExplorerShare: coerceStudioRailExplorerShare(
      incoming?.studioRailExplorerShare,
    ),
    // THE FILE TABS' HOME, and the widest untrusted surface on this list: a
    // record of records, whose leaves are PATHS. Every bound and every refusal
    // is stated in `uiStore/studio-file-tabs.ts`; what survives it is still
    // only a candidate, re-resolved segment by segment through main before a
    // tab exists.
    studioFileTabs: coerceStudioFileTabs(incoming?.studioFileTabs),
    sessionOrdinals: coerceSessionOrdinals(incoming?.sessionOrdinals),
    // The R3 frame's booleans: a hand-edited non-boolean degrades to the
    // value the store was constructed with, never reaching the solver.
    leftOpen: coerceBooleanPreference(incoming?.leftOpen, current.leftOpen),
    vexOpenChat: coerceBooleanPreference(incoming?.vexOpenChat, current.vexOpenChat),
    vexOpenPages: coerceBooleanPreference(incoming?.vexOpenPages, current.vexOpenPages),
    showAvatar: coerceBooleanPreference(incoming?.showAvatar, current.showAvatar),
    // The welcome token's own choice, added after v22 without a hop: a
    // payload that does not carry it hydrates to the store's default (shown).
    welcomeVexShown: coerceBooleanPreference(
      incoming?.welcomeVexShown,
      current.welcomeVexShown,
    ),
    // The welcome notice's dismissal, added the same way (no hop): absent or
    // off-shape degrades to the store's default, the notice shown.
    vexInferenceNoticeDismissed: coerceBooleanPreference(
      incoming?.vexInferenceNoticeDismissed,
      current.vexInferenceNoticeDismissed,
    ),
    // Her first-close hint's flag, added the same way (no hop): absent or
    // off-shape degrades to the store's default, not yet shown.
    kimmHintShown: coerceBooleanPreference(incoming?.kimmHintShown, current.kimmHintShown),
  };
}
