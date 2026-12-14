/**
 * TanStack Query key factories per skill §5. Centralised so M2-M5 view
 * code never assembles raw key arrays inline (and so invalidation
 * targets — `queryClient.invalidateQueries({ queryKey: systemKeys.all })`
 * — touch every consumer atomically).
 */

import type { AgentScanFilters } from "@shared/schemas/agent-scan-feed.js";
import type { PortfolioReadInput } from "@shared/schemas/portfolio.js";
import type { PortfolioHistoryInput } from "@shared/schemas/portfolio-history.js";

export const systemKeys = {
  all: ["system"] as const,
  health: () => ["system", "health"] as const,
  localRuntimeCheck: () => ["system", "localRuntimeCheck"] as const,
  osInfo: () => ["system", "osInfo"] as const,
  network: () => ["system", "network"] as const,
  runtime: () => ["system", "runtime"] as const,
  localRuntime: () => ["system", "localRuntime"] as const,
  runtimeMigration: () => ["system", "runtimeMigration"] as const,
};

export const superboardKeyKeys = {
  all: ["superboardKey"] as const,
  status: () => ["superboardKey", "status"] as const,
};

export const onboardingKeys = {
  all: ["onboarding"] as const,
  envState: () => ["onboarding", "envState"] as const,
  wizardState: () => ["onboarding", "wizardState"] as const,
  /** Per catalogue source: the OpenRouter public list or the Vex Cloud allowlist. */
  providerModels: (provider: "openrouter" | "vexcloud" = "openrouter") =>
    ["onboarding", "providerModels", provider] as const,
  providerEndpoints: (modelId: string) =>
    ["onboarding", "providerEndpoints", modelId] as const,
  // C3 — full-archive restore screen. Metadata-only backup listing (no
  // secrets, no paths). Invalidated after a successful restore so the list
  // refreshes if the archive set changed.
  backups: () => ["onboarding", "backups"] as const,
};

// ── Agent integration puzzle 1 ────────────────────────────────────────
// Each factory namespaces queries under a stable root so cross-cutting
// invalidation (`queryClient.invalidateQueries({ queryKey: messagesKeys.all })`)
// targets every consumer at once. Mutation hooks for fail-closed
// handlers do NOT invalidate query caches — there is no state change to
// surface until the matching puzzle ships the runtime.

// Puzzle 02 re-key: `sessionId` lives at position 1 so the live-event
// hook (`useTranscriptLiveSync`) can call
// `queryClient.invalidateQueries({ queryKey: messagesKeys.forSession(s) })`
// and match every tail / list / around variant for that session at once.
// Previous layout had `sessionId` at position 2 (after "tail"/"list"/
// "around"), which forced a per-variant + per-limit invalidation walk.
export const messagesKeys = {
  all: ["messages"] as const,
  /**
   * Prefix for every messages query of a session. Used as the invalidation
   * target on `engine.transcriptAppend` so the active transcript query
   * refetches in one call.
   */
  forSession: (sessionId: string) => ["messages", sessionId] as const,
  /**
   * Infinite transcript query (stage 8-2b) — newest page first, paging older
   * via cursor. Kept under the `forSession` prefix so a `transcriptAppend`
   * invalidation refetches it.
   */
  infinite: (sessionId: string, limit: number) =>
    ["messages", sessionId, "infinite", { limit }] as const,
};

export const usageKeys = {
  all: ["usage"] as const,
  sessionTotals: (sessionId: string, currency: string) =>
    ["usage", "sessionTotals", sessionId, { currency }] as const,
  lastTurn: (sessionId: string, currency: string) =>
    ["usage", "lastTurn", sessionId, { currency }] as const,
  contextWindow: (sessionId: string) =>
    ["usage", "contextWindow", sessionId] as const,
};

/**
 * Predicate for invalidating every usage query of one session at once.
 * All `usageKeys` factories intentionally keep `sessionId` at index 2
 * (`["usage", <kind>, sessionId, ...]`), so the live-sync hook and the
 * chat-submit success handler can target one session without
 * enumerating each kind/currency variant. Named here so the positional
 * contract is stated once.
 */
export function isUsageQueryForSession(
  queryKey: readonly unknown[],
  sessionId: string,
): boolean {
  return queryKey[0] === "usage" && queryKey[2] === sessionId;
}

/**
 * Compaction status (stage 7-1) — one read per session. Drives the Track-2
 * worker chip in the runtime bar (queued / compacting / failed).
 */
export const compactionKeys = {
  all: ["compaction"] as const,
  status: (sessionId: string) => ["compaction", "status", sessionId] as const,
  history: (sessionId: string) => ["compaction", "history", sessionId] as const,
  /** Compaction v2 — the session's `compaction_preparations` progress row. */
  preparation: (sessionId: string) =>
    ["compaction", "preparation", sessionId] as const,
};

/** Long-term memory inspection (S9 rewire) — global store list, keyed by status filter. */
export const longMemoryKeys = {
  all: ["longMemory"] as const,
  list: (status: string) => ["longMemory", "list", status] as const,
};

/**
 * Memory-manager inspector (S10) — global candidate buffer / decision audit /
 * job queue, keyed by the active filter. Read-only; no mutation hooks exist.
 */
export const memoryInspectorKeys = {
  all: ["memoryInspector"] as const,
  candidates: (status: string) =>
    ["memoryInspector", "candidates", status] as const,
  decisions: (decisionType: string) =>
    ["memoryInspector", "decisions", decisionType] as const,
  jobsSummary: () => ["memoryInspector", "jobsSummary"] as const,
};

/** Session-memory management (stage 7-2a) — per-session list + stats. */
export const memoryKeys = {
  all: ["memory"] as const,
  sessionList: (sessionId: string) =>
    ["memory", "sessionList", sessionId] as const,
  stats: (sessionId: string) => ["memory", "stats", sessionId] as const,
};

export const runtimeKeys = {
  all: ["runtime"] as const,
  state: (sessionId: string) => ["runtime", "state", sessionId] as const,
  /** The sessions with a turn running, app-wide (the chats list's marks). */
  working: () => ["runtime", "working"] as const,
};

export const missionKeys = {
  all: ["mission"] as const,
  draft: (sessionId: string) => ["mission", "draft", sessionId] as const,
  /**
   * Puzzle 04 phase 6 — contract status (current vs. accepted hash +
   * isAccepted/isDirty booleans). Used by MissionContractCard to
   * gate the Accept button.
   */
  diff: (sessionId: string, missionId: string) =>
    ["mission", "diff", sessionId, missionId] as const,
  /**
   * Session-wide diff-invalidation prefix — matches every `diff(sessionId,
   * missionId)` entry for a session regardless of which mission id is
   * current (TanStack's default fuzzy `invalidateQueries` matching), so
   * `useMissionLiveSync` can refresh the diff without knowing the active
   * mission id. Mirrors `messagesKeys.forSession`.
   */
  diffsForSession: (sessionId: string) => ["mission", "diff", sessionId] as const,
  /**
   * Puzzle 04 phase 7 — latest terminal accepted mission for
   * `/mission-renew`. Returns `{ missionId }` or null. Invalidated on
   * any mutation that may flip a mission to terminal (start, stop,
   * recover) or accept a new contract.
   */
  renewableSource: (sessionId: string) =>
    ["mission", "renewableSource", sessionId] as const,
};

export const approvalsKeys = {
  all: ["approvals"] as const,
  pending: (sessionId: string) => ["approvals", "pending", sessionId] as const,
  /**
   * App-wide pending inbox (DESK RULE global affordance). A distinct
   * `"pendingAll"` segment so it never prefix-matches a per-session
   * `pending`/`history` invalidation (and they never match it) — the two
   * caches invalidate independently.
   */
  pendingAll: () => ["approvals", "pendingAll"] as const,
  detail: (id: string) => ["approvals", "detail", id] as const,
  history: (sessionId: string, limit: number) =>
    ["approvals", "history", sessionId, { limit }] as const,
};

export const walletsKeys = {
  all: ["wallets"] as const,
  available: () => ["wallets", "available"] as const,
  sessionScope: (sessionId: string) =>
    ["wallets", "sessionScope", sessionId] as const,
  preparedIntent: (sessionId: string, intentId: string) =>
    ["wallets", "preparedIntent", sessionId, intentId] as const,
};

export const modelsKeys = {
  all: ["models"] as const,
  available: () => ["models", "available"] as const,
  /** One chosen source's list (a saved key by id, or Vex Inference); under `available`, so a reset of it resets these. */
  availableFor: (source: string) => ["models", "available", source] as const,
  /** Settings > Models: the user's own keys (a view, never a key). */
  ownKeys: () => ["models", "ownKeys"] as const,
};

export const sessionModelKeys = {
  all: ["sessionModel"] as const,
  detail: (sessionId: string) =>
    ["sessionModel", "detail", sessionId] as const,
};

/**
 * Portfolio (stage 3) - multi-scope POSITION portfolio.
 */
export const portfolioKeys = {
  all: ["portfolio"] as const,
  /**
   * Keyed by the COMPLETE read input, because every field of it changes which
   * wallets the answer covers.
   *
   * It used to be `(scope, activeSessionId)`, which was exactly right for the
   * two scopes that existed: `null` meant global, a uuid meant that session.
   * The B0 `project` arm broke it. A project has no session id, so every
   * project keyed as `["portfolio", "project", null]` - one cache row shared by
   * every project in Vex, handing whichever project rendered second the first
   * one's balances. `{ scope: "project", walletId }` collided with the same
   * project's aggregate for the same reason.
   *
   * The switch has no default: a new arm in `portfolioReadInputSchema` fails to
   * compile here rather than silently keying as something else. The `global`
   * and `session` keys are byte-identical to the ones this replaced, so no
   * existing cache entry moves.
   */
  read: (input: PortfolioReadInput) => {
    switch (input.scope) {
      case "global":
        return ["portfolio", "global", input.walletAddress ?? null] as const;
      case "session":
        return ["portfolio", "session", input.sessionId] as const;
      case "project":
        return [
          "portfolio",
          "project",
          input.projectId,
          input.walletId ?? null,
        ] as const;
    }
  },
  /**
   * WP-L2 — the welcome-screen per-wallet switcher: the GLOBAL scope
   * narrowed to one inventory wallet. Keyed separately from `read` (distinct
   * segment, not reusing the `scope`/`activeSessionId` shape) so a wallet
   * drill-down never collides with the aggregate global cache entry.
   */
  readWallet: (walletAddress: string) =>
    ["portfolio", "wallet", walletAddress] as const,
  /**
   * The wallet total over time (`vex.portfolio.readHistory`): a `history`
   * segment no other portfolio key uses, the range, then the WHOLE scope
   * input (TanStack hashes the object by value). Two consequences, both
   * deliberate:
   *
   *  - two scopes or two ranges never share a cache row, for the reason
   *    `read` documents above (a shared row hands one scope another's money),
   *    and a new scope arm is keyed by its own fields without a change here;
   *  - the key starts with `portfolio`, so the activity-push invalidations and
   *    the refresh button, which all target `portfolioKeys.all` as a prefix,
   *    re-read the history in the same breath as the total it must agree with.
   */
  history: (input: PortfolioHistoryInput) =>
    ["portfolio", "history", input.range, input.wallets] as const,
  /**
   * Token history (chronos-shell) — the global-scope per-token TX history
   * screen. Keyed by the exact `(chainId, tokenAddress)` identity so
   * switching tokens (or re-opening the same one) hits a distinct/reused
   * cache entry; the infinite-query page params are NOT part of the key
   * (TanStack tracks pages internally per key).
   */
  tokenHistory: (chainId: number, tokenAddress: string) =>
    ["portfolio", "tokenHistory", chainId, tokenAddress] as const,
  /**
   * Agent Scan — the global full-history activity feed. Keyed by the whole
   * filter object so each filter combination is its own cache entry (TanStack
   * hashes the object deterministically); page params are NOT part of the key.
   * Callers must pass a STABLE object (memoized on the selection), otherwise
   * every render mints a new key.
   */
  agentScan: (filters: AgentScanFilters) =>
    ["portfolio", "agentScan", filters] as const,
};

/**
 * User-triggered updater (M13) — a single global status entry. Kept live by
 * `useUpdaterLiveSync` (main-pushed `EV.updater.status` events → cache).
 */
export const updaterKeys = {
  all: ["updater"] as const,
  status: () => ["updater", "status"] as const,
};

/**
 * VEX market snapshot (T1) — a single global entry for the welcome-screen price
 * widget. Kept live by `useVexMarket`'s effect (main-pushed `EV.market.vex`
 * events → cache).
 */
export const marketKeys = {
  all: ["market"] as const,
  snapshot: () => ["market", "vex", "snapshot"] as const,
  /** One analysis card read: the market identity, interval and cut-off are the key. */
  technicalAnalysis: (input: unknown) => ["market", "technicalAnalysis", input] as const,
};

/**
 * Watchlist and price alerts (F01) - one entry for the page's snapshot: the
 * followed tokens with prices, the active alerts and the fired ones. Kept
 * fresh by a 60 s refetch while the page is open, by every mutation, and by
 * the main-pushed `EV.alerts.priceAlertFired` event.
 */
/**
 * Ask-user: the questions the agent asked mid-turn. `session` is one
 * session's questions (the card and the transcript rows); `pending` is every
 * waiting question across sessions (Needs you). Both are re-read on the
 * main-pushed `EV.askUser.changed` signal.
 */
export const askUserKeys = {
  all: ["askUser"] as const,
  session: (sessionId: string) => ["askUser", "session", sessionId] as const,
  pending: () => ["askUser", "pending"] as const,
};

export const alertsKeys = {
  all: ["alerts"] as const,
  watchlist: () => ["alerts", "watchlist"] as const,
  tokenSearch: (chain: string, query: string) => ["alerts", "tokenSearch", chain, query] as const,
};

/**
 * Followed wallets - one entry for the list: the wallets, the chains on offer
 * and the unacknowledged notices. Kept fresh by every mutation and by the
 * main-pushed `EV.followedWallets.activity` event.
 */
export const followedWalletsKeys = {
  all: ["followedWallets"] as const,
  list: () => ["followedWallets", "list"] as const,
};

/**
 * The audit log (Settings > Records > Audit log): one entry per Show filter
 * group, each paged by `seq`. Read on opening the page, never pushed.
 */
export const auditLogKeys = {
  all: ["auditLog"] as const,
  list: (group: string | null) => ["auditLog", "list", group ?? "all"] as const,
};

/**
 * Vex Studio host status (B0) - one global entry. Kept live by
 * `useStudioHostStatus`'s effect (main-pushed `EV.studio.hostStatus` events ->
 * cache); the query itself is only the first read.
 */
export const studioKeys = {
  all: ["studio"] as const,
  hostStatus: () => ["studio", "hostStatus"] as const,
  /**
   * Bridge readiness (B1.6), and it is NOT kept live by any event. The answer
   * moves only when somebody installs a Go toolchain or runs a build outside
   * Vex, which nothing in main observes. Read on Studio entry, re-read when the
   * user presses re-check.
   */
  bridgeReadiness: () => ["studio", "bridgeReadiness"] as const,
};

/**
 * Image locker (C2) — the GLOBAL library of pre-staged token-launch images.
 * No session segment anywhere, by design: the locker belongs to the user, not
 * to a conversation, so there is nothing to scope it by.
 *
 * `thumb` is keyed per image and deliberately separate from `list`, mirroring
 * the IPC split: the metadata list stays a cheap read, and each ≤20 KB `data:`
 * URL is fetched by its own tile on mount rather than prefetched as a batch.
 */
export const imageKeys = {
  all: ["images"] as const,
  list: () => ["images", "list"] as const,
  thumb: (imageId: string) => ["images", "thumb", imageId] as const,
};

/**
 * Board token icons. Keyed by the icon handle ALONE, deliberately: the same
 * token can appear on several boards in one transcript, and the bytes behind a
 * handle are the same bytes either way. Keying by board or by card would fetch
 * one asset once per place it is shown.
 */
export const boardLiveKeys = {
  all: ["board-live"] as const,
  /** Whether live figures are reachable at all in this build. Asked once. */
  capability: () => ["board-live", "capability"] as const,
};

export const boardIconKeys = {
  all: ["board-icons"] as const,
  icon: (iconId: string) => ["board-icons", iconId] as const,
};

/**
 * Board DETAILS - the contract-safety, holder and lock read behind every
 * card's chip and the chat card's tally.
 *
 * KEYED BY THE POOL SET, NOT BY THE BOARD. Two boards naming the same eight
 * pools are the same question, and the answer is the same bytes; keying by
 * board identity would ask the provider twice for one answer and let the two
 * copies drift apart between refreshes. The pool keys are joined in the order
 * the caller asks, because the answer is POSITIONAL against that order.
 */
export const boardDetailsKeys = {
  all: ["board-details"] as const,
  prefetch: (poolKeys: readonly string[]) =>
    ["board-details", "prefetch", poolKeys.join("|")] as const,
};

/**
 * Board SPARKLINES - one cold hydration for a whole board.
 *
 * Keyed by the pool set AND the resolution: the same pools at a different
 * resolution are a different line, and serving one under the other's key would
 * draw bars the card's label does not describe.
 */
export const boardSparklineKeys = {
  all: ["board-sparkline"] as const,
  hydrate: (poolKeys: readonly string[], resolution: string) =>
    ["board-sparkline", "hydrate", resolution, poolKeys.join("|")] as const,
};

/**
 * The agent-drafted launch form waiting on a session (C3b).
 *
 * SESSION-SCOPED, deliberately: the dialog it drives belongs to the session the
 * user is looking at, and a global key would pop another session's launch form
 * over the conversation they are actually reading.
 *
 * ONE LAUNCH DOMAIN. This used to be `tokenLaunchKeys`, alongside a `preview`
 * and a `myLaunches` entry for the Trench Express dialog. Migration 108 retired
 * that launchpad and pools.fun is now the only lane; its two-stage machine
 * drives `prepare`/`deploy` imperatively and caches neither, so the awaiting
 * read is the only launch key left.
 */
export const poolsLaunchKeys = {
  all: ["poolsLaunch"] as const,
  awaiting: (sessionId: string | null) =>
    ["poolsLaunch", "awaiting", sessionId] as const,
};


/** Vex Cloud sign-in and account (phase 1). */
export const vexCloudKeys = {
  all: ["vexCloud"] as const,
  account: () => ["vexCloud", "account"] as const,
  depositWallets: () => ["vexCloud", "depositWallets"] as const,
  withdrawal: (id: string) => ["vexCloud", "withdrawal", id] as const,
  withdrawalNotices: () => ["vexCloud", "withdrawalNotices"] as const,
  history: (kind: "activity" | "usage" | "deposits") => ["vexCloud", "history", kind] as const,
  alert: () => ["vexCloud", "alert"] as const,
  autoTopUp: () => ["vexCloud", "autoTopUp"] as const,
};
