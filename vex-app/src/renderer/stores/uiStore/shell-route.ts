/**
 * Shell-screen ROUTE CONTRACT — the discriminated union describing which
 * full-app overlay screen is open and what payload it carries.
 *
 * Split out of `uiStore.ts` (same-named sibling folder, repo-native pattern)
 * when the session-scope arms pushed that file toward the 550-line hard
 * limit. `uiStore.ts` re-exports every name here, so no caller's import
 * changes — this module is the ROUTE TYPES' owner, the store is still the
 * public entry point.
 *
 * SESSION SCOPE (C4). Two screens can be opened either globally (from the
 * welcome Portfolio tab / profile menu) or narrowed to ONE session (from the
 * session rail's cards): `assets` and `agentScan`. Both carry
 * `sessionId: string | null` — `null` is the global read, a uuid narrows it.
 * `agentScan` therefore has its OWN arm rather than sharing the payload-free
 * memory|sessions|howItWorks arm.
 *
 * PROJECT SCOPE (Studio parity decree, 2026-09-04). `agentScan` AND `assets`
 * can ALSO be narrowed to one Vex Studio project, from the project rail's own
 * Activity and Balances cards. Session and project are mutually exclusive -
 * two arms, not two nullable ids - and `agentScanRouteScope` /
 * `assetsRouteScope` below are the one reader each that turns a route into
 * the closed scope union. The narrowing itself is enforced in MAIN
 * (`agent-scan-db.ts` intersects the project's wallets with the inventory
 * allow-list; the portfolio read's `project` arm resolves the project's own
 * selection); a route only says which read was asked for.
 *
 * The token-history screen's `returnTo` is an OBJECT, not a bare string, so a
 * return to the All-assets screen carries the scope it was opened in. A bare
 * `"assets"` string re-minted the GLOBAL screen on close, silently widening a
 * session-scoped register behind the user's back.
 */

import type { ProviderName } from "@shared/schemas/provider.js";
import type { OwnKeyProviderId } from "@shared/schemas/own-model-keys.js";
import type { SessionModeFilter } from "../uiStore.js";
import type { RuntimeMode } from "./runtime-mode.js";

/**
 * Viewport rect of the trigger control that opened the current shell screen —
 * the expand-from-trigger anchor for the screen's enter animation. Plain
 * numbers (not a live DOMRect) so the store stays serializable. `null` = no
 * origin (the screen falls back to a centered expand). NOT persisted.
 */
export interface ShellScreenOrigin {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * Token identity + display metadata carried by the token-history route.
 * `chainId`/`tokenAddress` are the EXACT query identity (the IPC input schema
 * re-validates them at the boundary); `symbol` is RAW provider text —
 * consumers sanitize before display — and `tokenName` is the main-sanitized
 * display name. Neither symbol nor name is ever a query/cache/auth input.
 */
export interface ShellRouteToken {
  readonly chainId: number;
  readonly tokenAddress: string;
  readonly symbol: string | null;
  readonly tokenName: string | null;
}

/**
 * Where closing the token-history screen returns. `assets` CARRIES the scope
 * the All-assets screen was in when the eye was pressed, so a session- or
 * project-scoped register is restored with that same scope - never silently
 * re-minted global. The two `assets` members are the route's own two
 * narrowings (see `ShellRoute`), minus the origin.
 */
export type ShellRouteReturnTo =
  | { readonly kind: "shell" }
  | {
      readonly kind: "assets";
      readonly sessionId: string | null;
      readonly projectId?: undefined;
    }
  | {
      readonly kind: "assets";
      readonly sessionId?: null;
      readonly projectId: string;
    };

/** The bare-shell return, hoisted so callers share one frozen literal. */
export const RETURN_TO_SHELL: ShellRouteReturnTo = { kind: "shell" };

/**
 * Settings screen sections (Phase 2b — the in-shell Settings rebuild that
 * retired the reconfigure-wizard "Edit infrastructure" entry). Each section
 * hosts the matching wizard step form in back-edit mode. Carried on the
 * `settings` route so callers can deep-link a section (the welcome
 * Portfolio "Add wallet" row lands directly on `wallets`); `null` opens
 * the landing register.
 */
export type SettingsSection =
  /** The name Vex calls the user, and their time zone. */
  | "profile"
  | "vault"
  /** Spending limits for Full access: per trade, per day, Pause all. */
  | "spending"
  | "wallets"
  | "apiKeys"
  | "superboardKey"
  /** This computer's link to a VEX Cloud account. */
  | "cloudLink"
  /** The user's own MCP servers and their read-only tools (F12). */
  | "userMcp"
  /** Records: the audit log of the user's own changes, read-only. */
  | "auditLog"
  /**
   * The inference provider (Vex Inference or OpenRouter) and its model, with
   * the Vex Inference account (sign-in, linked wallets, the VEX balance)
   * under the Vex Inference choice.
   */
  | "inference"
  | "memory"
  | "tuning"
  /** The Lighter points campaign; the one section with no wizard step behind it. */
  | "lighterPoints"
  /** The bundled database and embeddings server; shown only on the native runtime. */
  | "localRuntime";

/**
 * Full-app overlay screen route (Chronos screens redesign, 2026-07-20;
 * atomised into ONE discriminated union in the token-history round so a
 * screen and its payload can never desync). The center panel is ALWAYS the
 * session panel; Memory, the sessions library and the "How Vex works" article
 * open as payload-free overlays expanding from their profile-menu rows;
 * `agentScan` is the full-history activity feed (global from the profile
 * menu, session-narrowed from the rail's Activity card); `assets` is the
 * All-assets register (global from the welcome Balances card, session-narrowed
 * from the rail's Balances card); `tokenHistory` is the per-token history
 * screen (the eye trigger on a token row), carrying the row's token identity
 * and the surface its close returns to; `portfolio`, `board` and `needsYou`
 * are the R3 pages, opened from the left sidebar's nav and the title bar.
 * `none` = no screen open. NOT persisted - launch-ephemeral, like
 * activeSessionId.
 */
export type ShellRoute =
  | { readonly kind: "none" }
  /**
   * The payload-free pages. `portfolio` and `board` are R3 pages in the centre
   * column (docs/design/R3-MINIMAL.md section 2): both sidebars stay standing
   * beside them.
   */
  | {
      readonly kind:
        | "memory"
        | "sessions"
        | "howItWorks"
        | "portfolio"
        | "board"
        /** The user's followed tokens and price alerts (F01). */
        | "watchlist"
        /** Movers, heatmap and lookup across exchanges (feature 6). */
        | "marketOverview"
        /** The Vex Cloud funding page: Deposit, Withdraw, Cashback, History. */
        | "vexCloudFunding";
      readonly origin: ShellScreenOrigin | null;
    }
  /**
   * NEEDS YOU, the R3 page of every decision that waits for the user
   * (docs/design/R3-MINIMAL.md section 8.5). `approvalId` names the decision
   * a Review key asked to open as the full card; absent or `null`, the page
   * opens its first decision. The page never decides anything by itself: the
   * card it opens carries the same two-step confirm as everywhere else.
   */
  | {
      readonly kind: "needsYou";
      readonly origin: ShellScreenOrigin | null;
      readonly approvalId?: string | null;
    }
  /**
   * AGENT SCAN, in its two mutually exclusive narrowings. TWO members rather
   * than one member with two nullable ids: a route carrying BOTH a session and
   * a project is not a scope, and the wire schema
   * (`agentScanFiltersSchema`) refuses it by name - a shape that cannot
   * represent it here is what keeps the renderer from ever constructing that
   * request. Read the scope through `agentScanRouteScope`, never by
   * re-deciding what a null means at each consumer.
   */
  | {
      readonly kind: "agentScan";
      readonly origin: ShellScreenOrigin | null;
      /** `null` = the full global feed; a uuid narrows it to one session. */
      readonly sessionId: string | null;
      readonly projectId?: undefined;
    }
  | {
      readonly kind: "agentScan";
      readonly origin: ShellScreenOrigin | null;
      readonly sessionId?: null;
      /** A uuid narrows the feed to ONE Vex Studio project's own wallets. */
      readonly projectId: string;
    }
  /**
   * ALL ASSETS, in the same two mutually exclusive narrowings as Agent Scan.
   * The project arm is what lets the Studio rail's Balances card offer the
   * same "View all assets" door the session rail has: before it, the route
   * could only say `sessionId: null`, which IS the global aggregate, so a
   * project rail hid the door rather than widen a project's money view to
   * every wallet Vex knows about. Read through `assetsRouteScope`.
   */
  | {
      readonly kind: "assets";
      readonly origin: ShellScreenOrigin | null;
      /** `null` = the global portfolio; a uuid narrows it to one session. */
      readonly sessionId: string | null;
      readonly projectId?: undefined;
    }
  | {
      readonly kind: "assets";
      readonly origin: ShellScreenOrigin | null;
      readonly sessionId?: null;
      /** A uuid narrows the register to ONE Vex Studio project's own wallets. */
      readonly projectId: string;
    }
  | {
      readonly kind: "settings";
      readonly origin: ShellScreenOrigin | null;
      readonly section: SettingsSection | null;
      /**
       * `inference` only: the provider choice the section opens on. Absent or
       * null shows the active provider. Showing a choice never switches the
       * provider; only that choice's own save does.
       */
      readonly inferenceProvider?: ProviderName | null;
      /**
       * `inference` only: opens the Own key side with Add key open on this
       * provider (the picker's Connect). Absent or null opens nothing.
       */
      readonly addKey?: OwnKeyProviderId | null;
    }
  | {
      readonly kind: "tokenHistory";
      readonly origin: ShellScreenOrigin | null;
      readonly token: ShellRouteToken;
      readonly returnTo: ShellRouteReturnTo;
    };

/**
 * Settings opened on the Inference section, showing `provider`'s choice (the
 * Vex Inference account, or the OpenRouter form), or the active provider
 * with null. Every way into the Vex Inference account (Fund's way back, the
 * welcome notice, the funding page's sign-in pointer) lands through this.
 */
export function inferenceSettingsRoute(
  provider: ProviderName | null,
  addKey: OwnKeyProviderId | null = null,
): Extract<ShellRoute, { readonly kind: "settings" }> {
  return { kind: "settings", origin: null, section: "inference", inferenceProvider: provider, ...(addKey !== null && { addKey }) };
}

/**
 * WHAT AN OPEN AGENT SCAN SCREEN IS NARROWED TO - the closed union every
 * consumer of the route reads instead of interpreting two nullable ids.
 *
 * It mirrors the wire contract's own narrowings (`agentScanFiltersSchema`:
 * `sessionId` XOR `projectId`, the inventory allow-list applying underneath
 * both), so a member added to one and not the other is a compile error rather
 * than a screen that silently opens the GLOBAL feed. Widening by accident is
 * the failure this type exists to prevent: on an audit surface it shows one
 * project's user every wallet Vex knows about.
 */
export type AgentScanRouteScope =
  | { readonly kind: "global" }
  | { readonly kind: "session"; readonly sessionId: string }
  | { readonly kind: "project"; readonly projectId: string };

/** The global feed, hoisted so callers share one frozen literal. */
export const GLOBAL_AGENT_SCAN_SCOPE: AgentScanRouteScope = { kind: "global" };

/**
 * The scope an open Agent Scan route describes.
 *
 * The ONE place a route's ids become a scope. `projectId` is checked FIRST and
 * the two are mutually exclusive by construction, so there is no ordering
 * question and no reachable state in which both are set.
 */
export function agentScanRouteScope(
  route: Extract<ShellRoute, { kind: "agentScan" }>,
): AgentScanRouteScope {
  if (route.projectId !== undefined) {
    return { kind: "project", projectId: route.projectId };
  }
  return route.sessionId === null || route.sessionId === undefined
    ? GLOBAL_AGENT_SCAN_SCOPE
    : { kind: "session", sessionId: route.sessionId };
}

/**
 * The scope's identity for a React `key` and for the screen's own remount
 * decision. Distinct per scope member AND per id: swapping between the global
 * feed, a session preset and a project preset must remount the screen rather
 * than reuse filter state that belonged to another scope.
 */
export function agentScanScopeKey(scope: AgentScanRouteScope): string {
  switch (scope.kind) {
    case "global":
      return "global";
    case "session":
      return `session:${scope.sessionId}`;
    case "project":
      return `project:${scope.projectId}`;
  }
}

/**
 * WHAT AN OPEN ALL-ASSETS SCREEN IS NARROWED TO - the same closed union shape
 * as `AgentScanRouteScope`, for the same reason: a consumer reads one scope
 * instead of interpreting two nullable ids, and a member added to the route
 * without a reader here is a compile error rather than a register that
 * silently opens on the GLOBAL portfolio. It is structurally the portfolio
 * cards' own `PortfolioCardScope`, so the screen feeds it to the same
 * `portfolioReadInputFor` mapper the rail's cards use.
 */
export type AssetsRouteScope =
  | { readonly kind: "global" }
  | { readonly kind: "session"; readonly sessionId: string }
  | { readonly kind: "project"; readonly projectId: string };

/** The global register, hoisted so callers share one frozen literal. */
export const GLOBAL_ASSETS_SCOPE: AssetsRouteScope = { kind: "global" };

/**
 * The scope an open All-assets route describes. `projectId` is checked FIRST
 * and the two arms are mutually exclusive by construction.
 */
export function assetsRouteScope(
  route: Extract<ShellRoute, { kind: "assets" }>,
): AssetsRouteScope {
  if (route.projectId !== undefined) {
    return { kind: "project", projectId: route.projectId };
  }
  return route.sessionId === null || route.sessionId === undefined
    ? GLOBAL_ASSETS_SCOPE
    : { kind: "session", sessionId: route.sessionId };
}

/**
 * The All-assets route for a scope - the ONE constructor, so the Balances
 * cards and the token-history return path build the same arm for the same
 * scope. Total over the union: a new scope member fails here, never opens the
 * global register.
 */
export function assetsRouteFor(
  scope: AssetsRouteScope,
  origin: ShellScreenOrigin | null,
): Extract<ShellRoute, { kind: "assets" }> {
  switch (scope.kind) {
    case "global":
      return { kind: "assets", origin, sessionId: null };
    case "session":
      return { kind: "assets", origin, sessionId: scope.sessionId };
    case "project":
      return { kind: "assets", origin, projectId: scope.projectId };
  }
}

/** The `returnTo` that brings a token-history close back to this scope. */
export function assetsReturnToFor(scope: AssetsRouteScope): ShellRouteReturnTo {
  switch (scope.kind) {
    case "global":
      return { kind: "assets", sessionId: null };
    case "session":
      return { kind: "assets", sessionId: scope.sessionId };
    case "project":
      return { kind: "assets", projectId: scope.projectId };
  }
}

/** The scope a token-history `returnTo: assets` carries - the reader's twin. */
export function assetsReturnToScope(
  returnTo: Extract<ShellRouteReturnTo, { kind: "assets" }>,
): AssetsRouteScope {
  if (returnTo.projectId !== undefined) {
    return { kind: "project", projectId: returnTo.projectId };
  }
  return returnTo.sessionId === null || returnTo.sessionId === undefined
    ? GLOBAL_ASSETS_SCOPE
    : { kind: "session", sessionId: returnTo.sessionId };
}

/**
 * The scope's identity for a React `key`: distinct per member AND per id, so
 * swapping between the global register, a session and a project remounts the
 * screen rather than reusing another scope's state.
 */
export function assetsScopeKey(scope: AssetsRouteScope): string {
  switch (scope.kind) {
    case "global":
      return "global";
    case "session":
      return `session:${scope.sessionId}`;
    case "project":
      return `project:${scope.projectId}`;
  }
}

/* ------------------------------ the nav ------------------------------------ */

/**
 * THE CHATS COLUMN'S NAV, as destinations (docs/design/H3-DESKTOP.md section
 * 4.6), in the nav's order: Chat, Missions, Watchlist, Overview, Portfolio,
 * Agent Scan, Lighter, Studio, Board, Settings (desktop keeps its page names
 * where H3 says Markets and Activity; Overview, the Market overview page, is
 * desktop's own, feature 6). One `navigate(destination)` store action maps
 * each onto the store's existing mechanisms, so the nav adds no state of its
 * own:
 *
 *  - Chat: agent mode, no page.
 *  - Missions: agent mode, no page, the sessions filter on its Mission tab.
 *  - Watchlist, Overview, Portfolio, Board, Settings: their page routes, in
 *    the current mode.
 *  - Agent Scan: its full global feed (the profile menu's own way in opens
 *    the same; Portfolio's activity card opens it narrowed).
 *  - Lighter, Studio: their runtime modes, no page.
 */
export type NavDestination =
  | "chat"
  | "missions"
  | "watchlist"
  | "marketOverview"
  | "portfolio"
  | "agentScan"
  | "lighter"
  | "studio"
  | "board"
  | "settings";

/** What a destination asks of the store: a mode (null keeps it), a route, a filter. */
export interface NavigationTarget {
  readonly mode: RuntimeMode | null;
  readonly route: ShellRoute;
  readonly sessionModeFilter: SessionModeFilter;
}

const NO_ROUTE: ShellRoute = { kind: "none" };

/**
 * The store change one nav press stands for. Pure, so the mapping is tested
 * without a store. Chat leaves the Mission tab (so the selected row moves back
 * to Chat) but keeps an Agent tab the user picked.
 */
export function navigationTarget(
  destination: NavDestination,
  current: SessionModeFilter,
  origin: ShellScreenOrigin | null = null,
): NavigationTarget {
  switch (destination) {
    case "chat":
      return {
        mode: "agent",
        route: NO_ROUTE,
        sessionModeFilter: current === "mission" ? "all" : current,
      };
    case "missions":
      return { mode: "agent", route: NO_ROUTE, sessionModeFilter: "mission" };
    case "portfolio":
      return { mode: null, route: { kind: "portfolio", origin }, sessionModeFilter: current };
    case "board":
      return { mode: null, route: { kind: "board", origin }, sessionModeFilter: current };
    case "watchlist":
      return { mode: null, route: { kind: "watchlist", origin }, sessionModeFilter: current };
    case "marketOverview":
      return { mode: null, route: { kind: "marketOverview", origin }, sessionModeFilter: current };
    case "agentScan":
      return {
        mode: null,
        route: { kind: "agentScan", origin, sessionId: null },
        sessionModeFilter: current,
      };
    case "settings":
      return {
        mode: null,
        route: { kind: "settings", origin, section: null },
        sessionModeFilter: current,
      };
    case "lighter":
      return { mode: "lighter", route: NO_ROUTE, sessionModeFilter: current };
    case "studio":
      return { mode: "studio", route: NO_ROUTE, sessionModeFilter: current };
  }
}

/**
 * The nav row that reads as selected, or `null` when the screen is none of the
 * nav's destinations. It follows the REAL destination, page first, then mode:
 *
 *  - an open page with a row of its own selects that row: Agent Scan selects
 *    its own row in every scope it opens with (the global feed, one chat's, one
 *    project's), and Portfolio's subpages, All assets and Token history,
 *    select Portfolio;
 *  - a page with no row of its own (Memory, Sessions, How Vex works, Needs
 *    you) selects NOTHING: the chat or desk behind it is not where the user is;
 *  - with no page, the mode's row: Lighter, Studio, and in the agent workspace
 *    Missions when the Mission tab is on or the chat in view IS a mission
 *    (`activeSessionMode`), else Chat.
 *
 * The session's mode is not store state (it is a read of the session), so the
 * caller that has the session rows passes it; `null` says it is not known, and
 * the Mission tab then decides alone.
 */
export function selectNavDestination(
  state: {
    readonly runtimeMode: RuntimeMode;
    readonly shellRoute: ShellRoute;
    readonly sessionModeFilter: SessionModeFilter;
  },
  activeSessionMode: "agent" | "mission" | null = null,
): NavDestination | null {
  switch (state.shellRoute.kind) {
    case "none":
      break;
    case "settings":
      return "settings";
    case "agentScan":
      return "agentScan";
    case "portfolio":
    case "assets":
    case "tokenHistory":
      return "portfolio";
    case "board":
      return "board";
    case "watchlist":
      return "watchlist";
    case "marketOverview":
      return "marketOverview";
    default:
      return null;
  }
  if (state.runtimeMode === "lighter") return "lighter";
  if (state.runtimeMode === "studio") return "studio";
  return state.sessionModeFilter === "mission" || activeSessionMode === "mission"
    ? "missions"
    : "chat";
}
