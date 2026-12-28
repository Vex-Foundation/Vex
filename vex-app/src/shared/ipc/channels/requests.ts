/**
 * Request/response channel name constants (ipcMain.handle / ipcRenderer.invoke).
 *
 * Naming per skill §6:
 *   vex:<domain>:<action>          - request/response
 *   vex:cancel                     - renderer → main cancellation by requestId
 */

export const CH = {
  // Capabilities - feature flags, phase, onboarding completion
  capabilities: {
    get: "vex:capabilities:get",
  },

  // System - health, OS info, network probe
  system: {
    health: "vex:system:health",
    osInfo: "vex:system:osInfo",
    network: "vex:system:network",
    /** Which local runtime main runs: the native one (bundled binaries) or not. */
    runtime: "vex:system:runtime",
    /** The native runtime's start as it stands, for a screen that arrives late. */
    runtimeStatus: "vex:system:runtimeStatus",
    /** Start the native runtime again after a failure; a no-op otherwise. */
    runtimeRetry: "vex:system:runtimeRetry",
    /** Settings "Local runtime": release, binary versions, data sizes. */
    runtimeInfo: "vex:system:runtimeInfo",
    /** Stop the native runtime and start it again (Settings). */
    runtimeRestart: "vex:system:runtimeRestart",
    /** Delete the local database after a typed confirmation, then relaunch into setup. */
    runtimeReset: "vex:system:runtimeReset",
    /** System Check's native-runtime facts: bundled binaries, disk, memory. Starts nothing. */
    localRuntimeCheck: "vex:system:localRuntimeCheck",
    /**
     * Whether this install's data must first be moved from the previous
     * release's stack; the native runtime does not start until it is not.
     */
    runtimeMigrationStatus: "vex:system:runtimeMigrationStatus",
    /** Move the data (joins a move in flight); resolves when it settles. */
    runtimeMigrationMove: "vex:system:runtimeMigrationMove",
    /** A fresh native database instead of the move; the old data is kept where it is. */
    runtimeMigrationStartFresh: "vex:system:runtimeMigrationStartFresh",
    /** Remove the previous release's data once the move completed (no UI yet). */
    runtimeMigrationRemoveOldData: "vex:system:runtimeMigrationRemoveOldData",
    /** OS-native turn-complete notification (A34); main checks focus itself. */
    notifyTurnComplete: "vex:system:notifyTurnComplete",
    /** Recolour the Windows/Linux title bar overlay on a theme change. */
    setTitleBarOverlay: "vex:system:setTitleBarOverlay",
  },

  // Database - migrations + status (M6)
  database: {
    migrate: "vex:database:migrate",
    status: "vex:database:status",
  },

  secrets: {
    status: "vex:secrets:status",
    unlock: "vex:secrets:unlock",
    lock: "vex:secrets:lock",
    resetToFreshVault: "vex:secrets:resetToFreshVault",
    changePassword: "vex:secrets:changePassword",
  },

  // Unlock with Touch ID (macOS) / Windows Hello (Windows). Main seals and
  // opens the vault password through the OS; nothing secret comes back.
  biometric: {
    status: "vex:biometric:status",
    enable: "vex:biometric:enable",
    disable: "vex:biometric:disable",
    unlock: "vex:biometric:unlock",
    unlockEmbedded: "vex:biometric:unlockEmbedded",
    moveEmbedded: "vex:biometric:moveEmbedded",
    cancelEmbedded: "vex:biometric:cancelEmbedded",
  },

  // The vault recovery code. Main makes the code, keeps only its public key
  // and the password sealed to it, and opens the vault with it from the lock
  // screen; the code crosses back once, when made, and the password never.
  vaultRecovery: {
    status: "vex:vaultRecovery:status",
    create: "vex:vaultRecovery:create",
    recover: "vex:vaultRecovery:recover",
    setNewPassword: "vex:vaultRecovery:setNewPassword",
  },

  // Wallet - sudo-style ops on existing keystores (Phase 2 feature #6)
  wallet: {
    remove: "vex:wallet:remove",
    restoreRemoved: "vex:wallet:restoreRemoved",
    listRemoved: "vex:wallet:listRemoved",
    exportPrivateKey: "vex:wallet:exportPrivateKey",
  },

  // Onboarding - wizard step actions (M7–M11)
  onboarding: {
    getEnvState: "vex:onboarding:getEnvState",
    getWizardState: "vex:onboarding:getWizardState",
    setWizardState: "vex:onboarding:setWizardState",
    keystoreSet: "vex:onboarding:keystoreSet",
    walletGenerateEvm: "vex:onboarding:walletGenerateEvm",
    walletImportEvm: "vex:onboarding:walletImportEvm",
    walletGenerateSolana: "vex:onboarding:walletGenerateSolana",
    walletImportSolana: "vex:onboarding:walletImportSolana",
    walletRestoreFromBackup: "vex:onboarding:walletRestoreFromBackup",
    walletListBackups: "vex:onboarding:walletListBackups",
    walletRestoreArchive: "vex:onboarding:walletRestoreArchive",
    walletOpenBackupFolder: "vex:onboarding:walletOpenBackupFolder",
    walletAddEvm: "vex:onboarding:walletAddEvm",
    walletAddSolana: "vex:onboarding:walletAddSolana",
    walletImportAddEvm: "vex:onboarding:walletImportAddEvm",
    walletImportAddSolana: "vex:onboarding:walletImportAddSolana",
    walletExportAll: "vex:onboarding:walletExportAll",
    apiKeysSet: "vex:onboarding:apiKeysSet",
    embeddingConfigure: "vex:onboarding:embeddingConfigure",
    agentCoreConfigure: "vex:onboarding:agentCoreConfigure",
    providerListModels: "vex:onboarding:providerListModels",
    providerListEndpoints: "vex:onboarding:providerListEndpoints",
    /** The user's own (OpenAI-compatible) endpoint's tool-capable models. */
    providerListOpenAICompatibleModels: "vex:onboarding:providerListOpenAICompatibleModels",
    providerTest: "vex:onboarding:providerTest",
    providerPersist: "vex:onboarding:providerPersist",
    completeSetup: "vex:onboarding:completeSetup",
  },

  // Sessions - multi-session shell (M12, Phase 2)
  sessions: {
    create: "vex:sessions:create",
    list: "vex:sessions:list",
    get: "vex:sessions:get",
    setPinned: "vex:sessions:setPinned",
    rename: "vex:sessions:rename",
    delete: "vex:sessions:delete",
    /**
     * Branch/fork (A14): new session seeded with a copy of the source
     * transcript prefix up to an anchor message, inclusive. The source is
     * never rewritten; blocked states return a named discriminated outcome.
     */
    branch: "vex:sessions:branch",
    /**
     * Native, path-private Markdown transcript export. Main owns the save
     * dialog and the destination path; the renderer receives only
     * `saved | cancelled` (or a redacted error) - never the path.
     */
    exportMarkdown: "vex:sessions:exportMarkdown",
    /**
     * Global runtime model resolution for a session. `getModel` is
     * read-only and reports the model the engine resolves from
     * `AGENT_PROVIDER`/`AGENT_MODEL` (source: global default vs.
     * unconfigured). Vex uses one global model for every session - there
     * is no per-session model write.
     */
    getModel: "vex:sessions:getModel",
    // Session-scoped plan-mode (the agent-authored "HOW"). Works in agent AND
    // mission sessions. `planAccept` also resumes a plan-acceptance-paused run.
    planGet: "vex:sessions:planGet",
    planSetEnabled: "vex:sessions:planSetEnabled",
    planAccept: "vex:sessions:planAccept",
  },

  // Chat - operator text routed to agent or mission setup/run.
  chat: {
    submit: "vex:chat:submit",
    /**
     * Steering (A33): persist a user message into a LIVE turn for delivery
     * at the next tool-batch boundary (never mid tool call). Returns
     * `queued_live` or `no_active_turn`; the renderer falls back to a
     * normal submit on the latter. `chat.submit` semantics are untouched.
     */
    steer: "vex:chat:steer",
  },

  // ── Agent integration puzzle 1 (typed bridge surface) ─────────────────
  // Each namespace is a new VexDomain with paired Zod shared schemas.
  // Read-only and mutating handlers are all DB-backed (the puzzle-1
  // `*.feature_unavailable` fail-closed stubs are retired). Renderer
  // never sees raw DB JSONB - every mapper is allowlist + Zod validated
  // in main.

  // Messages - paginated transcript reads. Live transcript only; archive
  // rows are not exposed to the renderer.
  messages: {
    list: "vex:messages:list",
    getTail: "vex:messages:getTail",
    getAround: "vex:messages:getAround",
  },

  // Runtime - durable control plane for an active mission run. `getState`
  // resolves the active run row for the session; control mutations are
  // DB-backed pause/stop/resume + leases (puzzle 03).
  runtime: {
    getState: "vex:runtime:getState",
    requestPause: "vex:runtime:requestPause",
    requestStop: "vex:runtime:requestStop",
    requestResume: "vex:runtime:requestResume",
    cancelWake: "vex:runtime:cancelWake",
    /** The sessions with a turn running, app-wide: ids only (the chats list's marks). */
    listWorking: "vex:runtime:listWorking",
  },

  // Mission - draft/contract/command surface. `getDraft` is read-only;
  // host-only acceptance + lifecycle commands drive the rest. Mission
  // control is button-driven (the slash-command layer was removed).
  mission: {
    getDraft: "vex:mission:getDraft",
    updateDraft: "vex:mission:updateDraft",
    getDiff: "vex:mission:getDiff",
    acceptContract: "vex:mission:acceptContract",
    start: "vex:mission:start",
    continue: "vex:mission:continue",
    recover: "vex:mission:recover",
    renew: "vex:mission:renew",
    retry: "vex:mission:retry",
    edit: "vex:mission:edit",
    stop: "vex:mission:stop",
    getRenewableSource: "vex:mission:getRenewableSource",
    setAutoRetry: "vex:mission:setAutoRetry",
    /** Host-only writer for the two autonomous token-launch ceilings (C6/C6b). */
    setLaunchCeilings: "vex:mission:setLaunchCeilings",
    /** Host writer for the mission contract's reasoning effort (Kairos E-1). */
    setReasoningEffort: "vex:mission:setReasoningEffort",
    setModel: "vex:mission:setModel",
    /**
     * Post-stop affordance: hand a stopped mission a new operator instruction
     * and restart it, instead of forcing the user to build a new mission from
     * scratch. Registered here in the same pass as the engine error/mission
     * event channels so the shared contract layer is touched once; the main
     * handler is wired separately.
     */
    restartWithInstruction: "vex:mission:restartWithInstruction",
  },

  // Approvals - queue browsing + decisions. Pending/get/history are
  // read-only (renderer never receives raw `tool_call` JSONB - mapper
  // extracts toolName/permissionAtEnqueue/reasoningPreview only).
  // approve/reject run the durable decision tx + background runtime
  // continuation (puzzle 05 phase 3).
  approvals: {
    listPending: "vex:approvals:listPending",
    // App-wide pending-approvals read (no sessionId) for the DESK RULE
    // global inbox - returns the same sanitized DTO plus the joined session
    // title. Session-scoped `listPending` stays the inline-card source.
    listPendingAll: "vex:approvals:listPendingAll",
    get: "vex:approvals:get",
    approve: "vex:approvals:approve",
    reject: "vex:approvals:reject",
    getHistory: "vex:approvals:getHistory",
  },

  // Wallets - per-session wallet scope contract. `listSessionWallets`
  // returns the DB-backed per-session scope (phase 5C).
  // setSessionWalletScope resolves wallet ids server-side and fails
  // closed on unknown ids (`wallets.invalid_selection`); prepared-intent
  // reads/cancels are DB-backed (phase 4). Wallet side effects are local
  // user-wallet flows only; no remote-signing action kind exists in the
  // app contract.
  wallets: {
    listAvailable: "vex:wallets:listAvailable",
    listSessionWallets: "vex:wallets:listSessionWallets",
    setSessionWalletScope: "vex:wallets:setSessionWalletScope",
    getPreparedIntent: "vex:wallets:getPreparedIntent",
    cancelPreparedIntent: "vex:wallets:cancelPreparedIntent",
  },

  // Models - global model resolution. Returns a single "configured
  // global default" derived from `AGENT_PROVIDER`/`AGENT_MODEL` in env.
  // No network call and no pricing/context claims; a future OpenRouter
  // `/models` catalogue fetch could enrich the option metadata.
  models: {
    listAvailable: "vex:models:listAvailable",
    // Settings > Models, the Own key side: the user's own API keys, the
    // default, and Fallback to Vex Inference. A key crosses IPC only into
    // `ownKeysAdd`; every answer carries the last four characters at most.
    ownKeysList: "vex:models:ownKeysList",
    ownKeysAdd: "vex:models:ownKeysAdd",
    ownKeysCheck: "vex:models:ownKeysCheck",
    ownKeysMakeDefault: "vex:models:ownKeysMakeDefault",
    ownKeysRemove: "vex:models:ownKeysRemove",
    ownKeysSetFallback: "vex:models:ownKeysSetFallback",
    ownKeysUse: "vex:models:ownKeysUse",
    // Add key's Load models for a direct provider (Anthropic, Google Gemini).
    // A key typed in the form (not yet saved) rides this one call to main.
    ownKeysListModels: "vex:models:ownKeysListModels",
  },

  // Usage - last-turn + session totals from `usage_log`. Currency
  // defaults to USD; provider/model columns from the DB row pass through
  // as `nullable` for older sessions. `getContextWindow` projects the
  // session's `token_count` against the global `AGENT_CONTEXT_LIMIT` for
  // the context meter (null result when the session is missing/deleted).
  usage: {
    getSessionTotals: "vex:usage:getSessionTotals",
    getLastTurn: "vex:usage:getLastTurn",
    getContextWindow: "vex:usage:getContextWindow",
  },

  // Compaction - Track-2 status + history (stages 7-1, 7-2a) + retry (8-5).
  // `getStatus` = latest job + active count for the runtime-bar chip;
  // `listHistory` = the session's compaction-generation timeline for the
  // memory panel (both app-scoped; null for missing/foreign sessions).
  // `retry` re-enqueues a permanently-failed generation for another attempt.
  //
  // `getPreparation` / `requestApply` (compaction v2) belong to the SECOND
  // compaction track - the `compaction_preparations` FSM behind the apply
  // button. `getPreparation` is a bounded progress projection (no corpus, no
  // summary, no error prose); `requestApply` performs exactly ONE compare-and-
  // swap `summary_ready → apply_requested` and never a cutover.
  compaction: {
    getStatus: "vex:compaction:getStatus",
    listHistory: "vex:compaction:listHistory",
    retry: "vex:compaction:retry",
    getPreparation: "vex:compaction:getPreparation",
    requestApply: "vex:compaction:requestApply",
  },

  // Long-term memory - read-only list of the GLOBAL long-term memory store
  // (memory-system S9 rewire). Sanitized metadata only (no content_md /
  // source_refs / embeddings). Deliberately NO mutation channel: the
  // lifecycle is owned by the agent's memory manager.
  longMemory: {
    list: "vex:longMemory:list",
  },

  // Memory-manager inspector (memory-system S10) - read-only window into the
  // manager's pipeline: pending candidates, decision audit, and job queue
  // status. Sanitized DTOs only (no content_md / evidence_refs / decision_hash
  // / embeddings / last_error). ZERO mutation channels by doctrine: the memory
  // lifecycle is exclusively manager-owned (S9).
  memoryInspector: {
    listCandidates: "vex:memoryInspector:listCandidates",
    listDecisions: "vex:memoryInspector:listDecisions",
    jobsSummary: "vex:memoryInspector:jobsSummary",
  },

  // Memory - read-only per-session memory list + stats (stage 7-2a).
  // Sanitized HARD (no narrative bodies / raw outstanding items / embeddings);
  // outstanding work is exposed as counts. App-scoped; null for missing sessions.
  memory: {
    listSession: "vex:memory:listSession",
    getStats: "vex:memory:getStats",
  },

  // Portfolio - read-only wallet-scoped reads (stage 3). `read` resolves a
  // server-side wallet address allow-list (global inventory or a session's
  // wallet scope) and aggregates `proj_balances` /
  // `proj_portfolio_snapshots` into a renderer-safe DTO. Renderer sends only
  // `scope`/`sessionId`; addresses are resolved in main and never cross the
  // boundary. (The retired `listMoves` feed was replaced by `listAgentScan`,
  // which is the single source of executed-activity truth.)
  portfolio: {
    read: "vex:portfolio:read",
    // The wallet total over time (the Portfolio page's equity chart) -
    // read-only. The renderer sends a range and the SAME scope `read` takes;
    // main resolves it through `read`'s own address allow-list and returns
    // complete snapshot cycles from `proj_portfolio_snapshots` on `read`'s
    // settled + in-transit basis, bounded at 500 points. Timestamps and USD
    // figures only; no address crosses the boundary.
    readHistory: "vex:portfolio:readHistory",
    // Chronos-shell - read-only, global-scope per-token TX history (the
    // click-through screen from a Balances/Assets token row). Server resolves
    // the GLOBAL configured wallet inventory (same allow-list as `read`'s
    // `scope: "global"`); the renderer supplies only `{chainId, tokenAddress,
    // cursor}`, never an address.
    listTokenHistory: "vex:portfolio:listTokenHistory",
    // Agent Scan - read-only, global-scope FULL-HISTORY activity feed, built on
    // the canonical `agent_activity` vocabulary alone (no legacy arm). Server
    // resolves the GLOBAL configured wallet inventory; the renderer supplies
    // only `{cursor, filters}`, never an address, and its optional
    // `filters.sessionId` can only NARROW that scope.
    listAgentScan: "vex:portfolio:listAgentScan",
    // Wave P - user-initiated portfolio refresh (the sidebar refresh button).
    // Runs a full balance sync + authoritative snapshot in the engine. The
    // engine holds a single-flight mutex (`fullBalanceSync` is NOT
    // concurrency-safe) and this handler rate-limits to one call per 30s,
    // returning a `throttled` DTO rather than an error. Public-address network
    // reads only - no keystore, no signing.
    refresh: "vex:portfolio:refresh",
  },

  // Watchlist and price alerts (F01). The user's followed tokens and the
  // alerts that notify once; nothing here trades or signs. Main waits for the
  // engine database, then calls the one engine service the chat tools also
  // use, so the limits and refusals are identical from either path. A
  // refusal is a value the page shows by name, never an IPC error.
  // Ask-user: the questions the agent asked in the middle of a turn. `list`
  // is one session's questions (the transcript), `listPending` every waiting
  // one (Needs you). `answer` and `skip` settle a question; main checks the
  // answers against the stored row and the turn resumes. Never an approval.
  askUser: {
    list: "vex:askUser:list",
    listPending: "vex:askUser:listPending",
    answer: "vex:askUser:answer",
    skip: "vex:askUser:skip",
  },

  alerts: {
    getWatchlist: "vex:alerts:getWatchlist",
    editWatchlist: "vex:alerts:editWatchlist",
    setPriceAlert: "vex:alerts:setPriceAlert",
    cancelPriceAlert: "vex:alerts:cancelPriceAlert",
    acknowledgeFired: "vex:alerts:acknowledgeFired",
    searchTokens: "vex:alerts:searchTokens",
  },

  // Followed wallets. Addresses the user follows for a notice when they
  // transact; nothing here signs, sends or creates an approval. Main waits for
  // the engine database, then calls the one engine service the chat tool also
  // uses. A refusal is a value the page shows by name, never an IPC error.
  // The audit log (Settings > Records > Audit log). Read-only: no channel
  // writes, edits or deletes a row, and the agent never reads it.
  auditLog: {
    list: "vex:auditLog:list",
  },

  followedWallets: {
    list: "vex:followedWallets:list",
    follow: "vex:followedWallets:follow",
    unfollow: "vex:followedWallets:unfollow",
    acknowledgeActivity: "vex:followedWallets:acknowledgeActivity",
  },

  // Market - read-only live VEX token metrics for the welcome-screen price
  // widget (T1). `getVexSnapshot` returns main's in-memory cache (no network
  // call from the handler); the live poll + `EV.market.vex` broadcast are owned
  // by the main-process market service. Renderer never fetches external APIs.
  market: {
    getVexSnapshot: "vex:market:getVexSnapshot",
    // The technical analysis card's chart and timeframe switch: main runs the
    // engine the protocol tools use, with the same loaders. Read-only; it
    // starts no agent turn, tool dispatch or signature.
    readTechnicalAnalysis: "vex:market:readTechnicalAnalysis",
    // The Market overview page: keyless exchange tickers and one coin's
    // markets, read in main by the handlers the agent's `market.*` tools run,
    // over their shared 60 second cache. One read in flight per view.
    readOverviewMovers: "vex:market:readOverviewMovers",
    readOverviewHeatmap: "vex:market:readOverviewHeatmap",
    lookupOverview: "vex:market:lookupOverview",
  },

  // Light it up - bounded Lighter reads. Main owns every provider request;
  // renderer inputs select only environment, market and candle resolution.
  // The account snapshot derives short-lived read authorization in main; no
  // auth token, signer, nonce or submission capability crosses this boundary.
  lighterTrading: {
    listMarkets: "vex:lighterTrading:listMarkets",
    getSnapshot: "vex:lighterTrading:getSnapshot",
    getCandleHistory: "vex:lighterTrading:getCandleHistory",
    // Authenticated account panel read. Main resolves the owning account from
    // the unlocked trading scope; renderer supplies only the environment and
    // never receives auth tokens. Positions/balances are public account-index
    // reads; open orders use a short-lived read-only auth derived in main.
    getAccount: "vex:lighterTrading:getAccount",
    listFills: "vex:lighterTrading:listFills",
    startCandleSubscription: "vex:lighterTrading:startCandleSubscription",
    stopCandleSubscription: "vex:lighterTrading:stopCandleSubscription",
    startPublicMarketSubscription: "vex:lighterTrading:startPublicMarketSubscription",
    stopPublicMarketSubscription: "vex:lighterTrading:stopPublicMarketSubscription",
    prepareDeskAction: "vex:lighterTrading:prepareDeskAction",
    getOnboardingChecklist: "vex:lighterTrading:getOnboardingChecklist",
    getAccountSetupStatus: "vex:lighterTrading:getAccountSetupStatus",
    reconcileKeyRegistration: "vex:lighterTrading:reconcileKeyRegistration",
    reconcileSetup: "vex:lighterTrading:reconcileSetup",
    getPendingAgentSetup: "vex:lighterTrading:getPendingAgentSetup",
    settleAgentSetup: "vex:lighterTrading:settleAgentSetup",
  },

  // Settings - read-only Phase 1 (Phase 2 dodaje setters)
  settings: {
    getChainEndpoints: "vex:settings:getChainEndpoints",
    setChainEndpoints: "vex:settings:setChainEndpoints",
    // The user's own MCP servers (F12). Settings only: chat can call an
    // enabled tool but never reach these channels, so trust is widened here.
    listUserMcp: "vex:settings:listUserMcp",
    addUserMcpServer: "vex:settings:addUserMcpServer",
    removeUserMcpServer: "vex:settings:removeUserMcpServer",
    setUserMcpToken: "vex:settings:setUserMcpToken",
    setUserMcpToolEnabled: "vex:settings:setUserMcpToolEnabled",
    setUserMcpToolAutoRun: "vex:settings:setUserMcpToolAutoRun",
    recheckUserMcpServer: "vex:settings:recheckUserMcpServer",
    getPreferences: "vex:settings:getPreferences",
    setTelemetryConsent: "vex:settings:setTelemetryConsent",
    // The OS notifications main raises outside a turn (F01 price alerts,
    // followed-wallet activity, Vex needs you and its app icon count).
    setNotificationPreferences: "vex:settings:setNotificationPreferences",
    // Whether the OS refused Vex's notifications, as far as Electron can tell.
    getNotificationStatus: "vex:settings:getNotificationStatus",
    getLighterIntegration: "vex:settings:getLighterIntegration",
    setLighterIntegration: "vex:settings:setLighterIntegration",
    inspectLighterCredentialConnections:
      "vex:settings:inspectLighterCredentialConnections",
    forgetLighterCredentialConnection:
      "vex:settings:forgetLighterCredentialConnection",
    // The Robinhood Chain points campaign, read on demand for every wallet
    // with a Lighter account registered through the app. Cancellable: the
    // renderer aborts it on navigation and on a second Refresh.
    lighterPoints: "vex:settings:lighterPoints",
    // Lighter trading setup: the agent's capital share (a preference the agent
    // READS, never authority) and the user's own leverage change. The leverage
    // pair is PREPARE/CONFIRM: prepare resolves and persists an immutable
    // proposal main issued, confirm carries only its id, so a renderer can
    // never hand main the terms it wants signed.
    getLighterTradingLimits: "vex:settings:getLighterTradingLimits",
    setLighterTradingLimits: "vex:settings:setLighterTradingLimits",
    getLighterLeverageOverview: "vex:settings:getLighterLeverageOverview",
    prepareLighterLeverage: "vex:settings:prepareLighterLeverage",
    confirmLighterLeverage: "vex:settings:confirmLighterLeverage",
    cancelLighterLeverage: "vex:settings:cancelLighterLeverage",
    reconcileLighterLeverage: "vex:settings:reconcileLighterLeverage",
    // Spending limits for Full access (SPEND_LIMITS.md): the person's per-trade
    // and daily limits and Pause all. Only the person changes them, here; a
    // change that WIDENS what Vex may spend needs the vault password or a
    // touch, checked in main. Writes are compare-and-set on `revision`.
    getSpendLimits: "vex:settings:getSpendLimits",
    updateSpendLimits: "vex:settings:updateSpendLimits",
    setSpendPause: "vex:settings:setSpendPause",
    // "Vex setup" user profile (display name, instructions, work
    // description) - DB-backed (soul singleton), replaces persona.md.
    getUserProfile: "vex:settings:getUserProfile",
    setUserProfile: "vex:settings:setUserProfile",
    // The member's own picture (Settings > Profile > Picture, migration 190):
    // read as a `data:` URL, set from bytes judged by content in the preload
    // and again in main, cleared. Local only; never in a prompt.
    getProfilePicture: "vex:settings:getProfilePicture",
    setProfilePicture: "vex:settings:setProfilePicture",
    clearProfilePicture: "vex:settings:clearProfilePicture",
    getSuperboardKey: "vex:settings:getSuperboardKey",
    generateSuperboardKey: "vex:settings:generateSuperboardKey",
    rotateSuperboardKey: "vex:settings:rotateSuperboardKey",
  },

  /**
   * The user's own BACKDROP under the glass shell - ONE image per installation,
   * no library. Bytes live main-side under CONFIG_DIR keyed by an OPAQUE
   * `bg_<32 hex>` id and are served through the app protocol's
   * `/user-backdrop/<id>` route; the pointer of record is `preferences.json`.
   * Every input is empty and strict: `pick` opens the MAIN-owned picker itself
   * (no path crosses), and because there is exactly one backdrop, `read` and
   * `clear` have no id to name either.
   *
   * Deliberately NOT a member of `images` above: that domain is the launch
   * locker, persisted with a launch lifecycle and on the signing path, while a
   * wallpaper is a preference with nothing downstream of it.
   */
  shellBackdrop: {
    pick: "vex:shellBackdrop:pick",
    clear: "vex:shellBackdrop:clear",
    read: "vex:shellBackdrop:read",
  },

  /**
   * SAVE A PICTURE the renderer drew (the PnL card's PNG) to a file the user
   * chooses. The renderer sends bounded PNG bytes and a suggested NAME; main
   * decodes them, opens the native save dialog parented to the window, and
   * writes only the path the user picked there. No path crosses either way:
   * the answer is `saved` or `cancelled`.
   */
  pictures: {
    save: "vex:pictures:save",
  },

  // Updater - user-triggered in-app update flow (M13). `check` may run on
  // app start/focus or manually; download + restart happen ONLY after an
  // explicit user action (skill vex-user-triggered-updates §"Non-negotiable
  // rules": no silent download/install). Renderer never receives installer
  // paths, artifact URLs, tokens, or raw metadata - only sanitized status.
  updater: {
    check: "vex:updater:check",
    getStatus: "vex:updater:getStatus",
    startUpdateNow: "vex:updater:startUpdateNow",
    cancelDownload: "vex:updater:cancelDownload",
    restartAndInstallNow: "vex:updater:restartAndInstallNow",
    openReleaseNotes: "vex:updater:openReleaseNotes",
  },

  // Telemetry - renderer-side error reporting (Sentry, opt-in only)
  telemetry: {
    reportRendererError: "vex:telemetry:reportRendererError",
    funnelStep: "vex:telemetry:funnelStep",
  },

  // Support - local-first bug report sink (Phase 1: persist; Phase 3: upload)
  // + "Open logs folder" (error-diagnostics phase D-FOLDER): main opens the
  // electron-log directory via shell.openPath; no in-app log viewer.
  support: {
    createBugReport: "vex:support:createBugReport",
    openLogsFolder: "vex:support:openLogsFolder",
  },

  /**
   * Trench image locker - GLOBAL and persistent, NOT session-scoped, so a
   * mission started tomorrow can use an image uploaded today.
   *
   * Bytes live main-side under userData keyed by an OPAQUE `imageId`; no
   * filesystem path ever crosses to the renderer, and `upload` opens the
   * main-owned picker itself (the renderer sends neither a path nor bytes).
   * A launch REQUIRES an image - that is a Vex product rule, not a contract
   * one: the Diamond accepts empty image bytes, we do not.
   *
   * `readThumb` returns a `data:` URL of the ALREADY-VALIDATED stored bytes
   * (≤20 KB) so the sidebar card can render without a path - `index.html`
   * pins `img-src 'self' data:`, so this stays CSP-clean. It is deliberately
   * separate from `list` so the metadata read stays cheap.
   */
  images: {
    list: "vex:images:list",
    upload: "vex:images:upload",
    delete: "vex:images:delete",
    readThumb: "vex:images:readThumb",
  },

  /**
   * Board token icons - one logo for one card of an agent-composed board.
   *
   * Deliberately NOT a member of `images` above: that domain is the user's own
   * launch locker, persisted on disk and on the signing path, while this one is
   * an in-memory cache over a public CDN with no durable state and nothing to
   * delete. Sharing a namespace would put two unrelated lifetimes and two
   * unrelated trust stories behind one name.
   *
   * The renderer sends an opaque handle it read out of a persisted board and
   * gets back a `data:` URL or a NAMED ABSENCE - never a URL, a host or raw
   * bytes. Around half of all pools have no artwork, so absence is the ordinary
   * answer here and the card draws a monogram instead.
   */
  boardIcons: {
    read: "vex:boardIcons:read",
  },

  /**
   * Board LIVE - a user-held lease that refreshes an open board's card metrics.
   *
   * Separate from `boardIcons` because the lifetimes are opposite: an icon is a
   * cached byte string with no owner and no end, while a lease is owned by one
   * window, ends on every exit path, and is the only thing in this app a
   * renderer can ask main to keep polling on its behalf. `capability` is asked
   * BEFORE the toggle renders so a build with no site bridge shows a disabled
   * control with an honest label rather than one that fails on first click.
   *
   * The subscribe response CARRIES the first snapshot, so there is no race
   * between claiming the lease and hearing its first tick.
   */
  boardLive: {
    capability: "vex:boardLive:capability",
    subscribe: "vex:boardLive:subscribe",
    unsubscribe: "vex:boardLive:unsubscribe",
  },

  /**
   * Board DETAILS - the contract-safety, holder and liquidity-lock read behind
   * a card's chip and the spotlight's bottom row.
   *
   * `read` is one pool; `prefetch` is a whole board in one call, because the
   * CHAT CARD states "3 clean checks - 2 high risk" before anything opens the
   * modal, and a card that opened eight IPC conversations of its own to say
   * that would be eight round trips for one sentence. Both are cached,
   * single-flighted and abortable in main; the renderer names a chain slug and
   * a pool address and nothing else - no host, route, deadline or field group
   * exists on this channel for a caller to turn.
   */
  boardDetails: {
    read: "vex:boardDetails:read",
    prefetch: "vex:boardDetails:prefetch",
  },

  /**
   * Board SPOTLIGHT - the per-pool reads the spotlight surface adds on top of
   * the card figures: the 30-day pair-local trader leaderboard, the volume and
   * buyer-pressure windows, the token's other pools, its promotion and
   * narrative context, and the live trade tape.
   *
   * Separate from `boardDetails` because the LIFETIMES differ: a details
   * bundle belongs to an open board, while every channel here belongs to one
   * open spotlight and is cut the instant the reader leaves it.
   */
  boardSpotlight: {
    topTraders: "vex:boardSpotlight:topTraders",
    momentum: "vex:boardSpotlight:momentum",
    otherPools: "vex:boardSpotlight:otherPools",
    context: "vex:boardSpotlight:context",
    tapePoll: "vex:boardSpotlight:tapePoll",
  },

  /**
   * Board CHART - the spotlight chart's view-time candle feed.
   *
   * One pool, one of FOUR pill resolutions (1H, 24H, 7D, 30D as `1m`, `15m`,
   * `2h`, `8h`), one fresh page of bars. Separate from `boardSparkline`
   * because the LIFETIMES and the policies differ: a sparkline is one cold
   * batch for a whole board, while this is a renderer-timed poll belonging to
   * one open spotlight, cut the instant the reader leaves it, and served from
   * NO positive cache because a forming bar is the reason it polls at all.
   */
  boardChart: {
    poll: "vex:boardChart:poll",
  },

  /**
   * Board SPARKLINE - the cold candle hydration behind the card price rows.
   *
   * One call per board, answered progressively in main. Measured: eight pools
   * strictly sequential cost 18.2 s and a progressive queue of width two cost
   * 11.5 s, which is why the pipeline lives in main with its own deadline
   * rather than as eight renderer-driven requests.
   */
  boardSparkline: {
    hydrate: "vex:boardSparkline:hydrate",
  },

  /**
   * pools.fun launches and creator-fee claims (domain `poolsLaunch`).
   *
   * TWO STAGES, and the split is the contract. `prepare` uploads the image,
   * calls the gateway's prepare endpoint and runs the full calldata verifier; it
   * signs nothing and returns an opaque `fingerprintId` beside the figures the
   * user must read. `deploy` takes ONLY that id, re-verifies, and authorizes
   * exactly the calldata and value the fingerprint names. The renderer therefore
   * cannot alter a launch between the screen the user approved and the signature
   * - it has no field with which to try.
   *
   * `claimPreview` simulates `collectAndClaim` and reports BOTH payout legs;
   * `claim` executes it as one activity carrying two output legs.
   *
   * TWO CANCELS, TWO OBJECTS. `cancel` ends a PREPARED launch by its verified
   * `fingerprintId`. `cancelAwaitingForm` ends the DRAFT an agent asked the
   * human to fill, by the `intentId` the awaiting read handed the renderer, and
   * wakes the agent turn parked on it - which is why dismissing that dialog
   * answers the agent at once instead of leaving it to the expiry sweep.
   * Neither reaches a signer.
   */
  poolsLaunch: {
    prepare: "vex:poolsLaunch:prepare",
    deploy: "vex:poolsLaunch:deploy",
    cancel: "vex:poolsLaunch:cancel",
    cancelAwaitingForm: "vex:poolsLaunch:cancelAwaitingForm",
    myLaunches: "vex:poolsLaunch:myLaunches",
    getAwaiting: "vex:poolsLaunch:getAwaiting",
    claimPreview: "vex:poolsLaunch:claimPreview",
    claim: "vex:poolsLaunch:claim",
  },

  /**
   * Vex Cloud (domain `vexCloud`), the inference provider paid in VEX.
   *
   * `signIn` SIGNS: main builds one strict EIP-4361 message per in-app EVM
   * wallet the user consented with (at most three), signs them with the
   * unlocked vault, and creates the account, signs in, or links new wallets
   * with a co-signature from an already-linked one. The session bearer goes
   * to the vault and never crosses this channel. `account` reads balances,
   * linked wallets and the rate; `signOut` removes the stored session.
   *
   * FUNDING (phase 2). `prepareDeposit` reads and mints a proposal; only
   * `submitDeposit` SIGNS (a VEX transfer to the pinned deposit address).
   * `prepareWithdrawal` mints a proposal and its idempotency key;
   * `submitWithdrawal` asks Vex Cloud to send VEX out. `claimCashback`
   * moves cashback to the balance. The rest are reads.
   */
  vexCloud: {
    signIn: "vex:vexCloud:signIn",
    account: "vex:vexCloud:account",
    signOut: "vex:vexCloud:signOut",
    depositWallets: "vex:vexCloud:depositWallets",
    prepareDeposit: "vex:vexCloud:prepareDeposit",
    submitDeposit: "vex:vexCloud:submitDeposit",
    prepareWithdrawal: "vex:vexCloud:prepareWithdrawal",
    submitWithdrawal: "vex:vexCloud:submitWithdrawal",
    withdrawal: "vex:vexCloud:withdrawal",
    claimCashback: "vex:vexCloud:claimCashback",
    activity: "vex:vexCloud:activity",
    usage: "vex:vexCloud:usage",
    deposits: "vex:vexCloud:deposits",
    // The cooling period. `cancelWithdrawal` stops a cooling withdrawal and
    // returns its VEX to the balance (it moves nothing out, so it is exempt
    // from the execution gate); `withdrawalNotices` reads the cooling
    // withdrawals this app did not start; `dismissWithdrawalNotice` is the
    // user's "It was me" on one of them.
    cancelWithdrawal: "vex:vexCloud:cancelWithdrawal",
    withdrawalNotices: "vex:vexCloud:withdrawalNotices",
    dismissWithdrawalNotice: "vex:vexCloud:dismissWithdrawalNotice",
    // Low-balance alert (a read and a setting) and the auto top-up standing
    // rule. `submitAutoTopUp` creates, edits, pauses, resumes or revokes the
    // authority the poller and the agent deposit tool spend under, so it is
    // execution-gated; the rest read or mint a proposal.
    alertGet: "vex:vexCloud:alertGet",
    alertSet: "vex:vexCloud:alertSet",
    autoTopUpGet: "vex:vexCloud:autoTopUpGet",
    prepareAutoTopUp: "vex:vexCloud:prepareAutoTopUp",
    submitAutoTopUp: "vex:vexCloud:submitAutoTopUp",
  },

  /**
   * This computer's link to a VEX Cloud account (Settings, Connections). Not
   * `vexCloud`, which is Vex Inference. Main holds the pass, the one-time code
   * and every address; each channel answers only where the link stands.
   */
  cloudLink: {
    view: "vex:cloudLink:view",
    refresh: "vex:cloudLink:refresh",
    start: "vex:cloudLink:start",
    answer: "vex:cloudLink:answer",
    cancel: "vex:cloudLink:cancel",
    disconnect: "vex:cloudLink:disconnect",
  },

  /**
   * Sending picked items to that account. The renderer names items by id and
   * may supply only edited words; main reads, filters and sends.
   */
  cloudSend: {
    options: "vex:cloudSend:options",
    summarizeChat: "vex:cloudSend:summarizeChat",
    send: "vex:cloudSend:send",
    openReview: "vex:cloudSend:openReview",
    chat: "vex:cloudSend:chat",
    continueChat: "vex:cloudSend:continueChat",
    openContinued: "vex:cloudSend:openContinued",
    mission: "vex:cloudSend:mission",
    continueMission: "vex:cloudSend:continueMission",
    sendMissionAgain: "vex:cloudSend:sendMissionAgain",
    openMission: "vex:cloudSend:openMission",
    missionHandover: "vex:cloudSend:missionHandover",
    takeBackMission: "vex:cloudSend:takeBackMission",
  },

  /**
   * Vex Studio projects (stage P). A project is a folder under the projects
   * root plus one backing `sessions` row (`mode = 'agent'`,
   * `scope = 'vex_studio'`).
   *
   * The renderer never sends or receives a filesystem capability here: it sends
   * a NAME, main derives the slug and resolves the root itself, and the DTO
   * carries only a root-relative path plus display-only label text.
   *
   * `updateScope` edits permission, wallet selection and the agent roster under
   * optimistic concurrency (`expectedScopeVersion`); a mismatch is refused with
   * `projects.scope_conflict` and writes nothing.
   *
   * `updateScope` also RENDERS the project's coding-agent config files and
   * instruction files (stage A5b) and returns what that reconciliation did,
   * per artifact. `repairFiles` runs the same reconciliation on demand and is
   * the ONLY path that overwrites an artifact a human edited after Vex wrote
   * it.
   *
   * ## `delete` - and the decision this surface reversed
   *
   * Through stage A5b this block read "Deletion is deliberately not part of
   * this surface yet" and "There is deliberately NO delete channel: A5 never
   * deletes files". THE OWNER REVERSED THAT ON 2026-08-28/29: a project the
   * user can create and never remove is not a workflow, and leaving removal to
   * the file manager left Vex's own durable rows - the backing session, the
   * approval audit, the installed agent config files - orphaned behind it. So
   * `delete` exists, and the constraints that motivated the original refusal
   * are met by its DESIGN rather than by its absence:
   *
   *  - IT IS A SOFT DELETE. `approval_intents.project_id` references
   *    `projects(id)` with no `ON DELETE` action precisely so the money-path
   *    audit outlives the project, and the backing session is never hard
   *    deleted anywhere in this app. A tombstone (`projects.deleted_at`) is
   *    what "deleted" means here; every authority gate reads active-only.
   *  - IT REMOVES ONLY WHAT VEX WROTE. Cleanup runs the `remove` subset of the
   *    installer plan against `project_file_provenance`, so an artifact Vex
   *    never recorded writing is never touched.
   *  - THE USER'S FOLDER IS OPT-IN AND GOES TO THE TRASH. `alsoTrashFolder`
   *    routes through `shell.trashItem` after a realpath check under the
   *    projects root; it is never an unlink, and its failure never rolls back
   *    the authority commit that already happened.
   *  - IT IS TYPED-CONFIRMATION GATED. `expectedName` is revalidated in main
   *    against the stored name, so a mis-aimed click cannot delete a project
   *    the user was not looking at.
   */
  projects: {
    create: "vex:projects:create",
    get: "vex:projects:get",
    list: "vex:projects:list",
    pendingCleanups: "vex:projects:pendingCleanups",
    updateScope: "vex:projects:updateScope",
    repairFiles: "vex:projects:repairFiles",
    delete: "vex:projects:delete",
  },

  /**
   * Vex Studio host status (stage B0). ONE read-only pull channel returning
   * main's in-memory `StudioHostStatus` cache; the live updates arrive on
   * `EV.studio.hostStatus`, which the same module publishes, so a pull and a
   * push can never disagree.
   *
   * The renderer learns state, a closed cause code and connection counts. It
   * never learns the endpoint path or pipe name, and never sees the readiness
   * barrier's prose or a bind error's text.
   */
  studio: {
    hostStatus: "vex:studio:hostStatus",
    /**
     * Does this installation HAVE a `vex-mcp` bridge binary, and when it does
     * not, what is the one thing the user can do about it? Read-only and
     * idempotent: the handler stats a path, and on a from-source run
     * additionally reads the Go pin out of `bridge/build.sh` and asks `go` for
     * its own version.
     *
     * Deliberately a PULL with no push twin, unlike `hostStatus`. The answer
     * changes only when somebody installs a toolchain or runs a build OUTSIDE
     * Vex, which no event in this process observes. A watcher would be a
     * second source of truth for a fact the user's own re-check establishes.
     *
     * The renderer learns closed state codes plus two pattern-bounded version
     * tokens. It never learns where the binary is, or is not.
     */
    bridgeReadiness: "vex:studio:bridgeReadiness",
  },

  /**
   * Vex Studio TERMINALS (stage B2) - the CONTROL plane.
   *
   * Every channel here is authority: main mints terminal ids, enforces the
   * per-project and global bounds, holds the project lifecycle gate's
   * `terminal` lease for each live terminal, and decides which window may
   * touch which id. The renderer never names a shell, a path or a pty.
   *
   * The high-volume DATA plane is deliberately NOT here. Terminal output and
   * its flow-control acknowledgements travel over a `MessagePort` minted by
   * `acquirePort` and handed to the window's preload; routing megabytes of
   * shell output through the privileged process would make main the bottleneck
   * for bytes nothing in it reads. The port carries no authority - the pty host
   * revalidates `(windowId, terminalId)` ownership on every packet it receives.
   *
   * `acquirePort` returns a ONE-SHOT nonce that also travels with the
   * transferred port, so preload can match the two; `confirmPort` is how
   * preload says it arrived. An unconfirmed nonce expires in ten seconds and
   * its port is torn down, so a port posted to a window that never came back
   * does not linger as a live conduit into the host.
   *
   * `availability` is SEPARATE from `studio.hostStatus`: that describes the MCP
   * host, a different process with a different failure mode, and collapsing the
   * two would render "the terminal subsystem gave up after six restarts" as an
   * MCP problem the user cannot act on.
   */
  terminalInput: {
    readClipboardContent: "vex:terminalInput:readClipboardContent",
    readClipboardText: "vex:terminalInput:readClipboardText",
    writeClipboardText: "vex:terminalInput:writeClipboardText",
    readClipboardFiles: "vex:terminalInput:readClipboardFiles",
    clipboardFilesReply: "vex:terminalInput:clipboardFilesReply",
  },
  terminal: {
    create: "vex:terminal:create",
    write: "vex:terminal:write",
    resize: "vex:terminal:resize",
    kill: "vex:terminal:kill",
    acquirePort: "vex:terminal:acquirePort",
    confirmPort: "vex:terminal:confirmPort",
    persistWorkspace: "vex:terminal:persistWorkspace",
    readWorkspace: "vex:terminal:readWorkspace",
    availability: "vex:terminal:availability",
    shellCatalogue: "vex:terminal:shellCatalogue",
    /**
     * A link the SHELL printed, which the user clicked.
     *
     * On this surface rather than beside the app-link allowlist because it is
     * a different authority: that list is Vex's own closed set of
     * destinations, this one is arbitrary text from the user's shell and its
     * authority is a native consent dialog per host per window per run. See
     * `main/ipc/terminal-links.ts`.
     */
    openLink: "vex:terminal:openLink",
    answerLink: "vex:terminal:answerLink",
  },

  /**
   * Vex Studio project files (stage B3a).
   *
   * Through B3a this block read "READ-ONLY... mutating a user's repo from the
   * tree is an approval-gated action that does not yet have one". THE GATE NOW
   * EXISTS (stage EXP-1), so `create`, `rename` and `delete` exist with it, and
   * every constraint the original refusal named is met by their DESIGN:
   *
   *  - THE USER IS THE ACTOR AND THE APPROVER. These are the user's own files
   *    in the user's own project, and the authority is the window the request
   *    came from (`ctx.event.sender.id`), never a model: nothing on the agent
   *    surface can reach these channels, and no tool proposes them.
   *  - DELETE IS CONFIRMED AND GOES TO THE TRASH. The renderer sends one only
   *    from its own consent dialog, and `mode` carries the disposition that
   *    dialog described; permanent removal is a second explicit choice, never a
   *    silent fallback from a trash that refused.
   *  - VEX'S OWN ARTIFACTS ARE REFUSED BY NAME. `AGENTS.md`, `CLAUDE.md`, every
   *    agent config the installer writes and everything under `.vex/` answer
   *    `vex_managed`: those files have an owner (the installer, and Repair), and
   *    a tree that let the user rename one would leave durable provenance
   *    pointing at a path that no longer exists.
   *  - NO CHANNEL TAKES A PATH, INCLUDING THESE. A create names a PARENT token
   *    plus one entry name; a rename names a node token plus one entry name. A
   *    rename therefore cannot move anything, and no request can address a
   *    destination outside the project because none can address a destination.
   *  - WRITES ARE SERIALISED PER PROJECT behind a bounded deadline, and the
   *    resolved path is re-derived, re-walked for symlinks and re-checked for
   *    containment immediately before the syscall - not once at admission.
   *
   * Every request addresses an opaque `FileNodeId` minted by main; no channel
   * on this surface accepts a path. `watchFile`/`unwatchFile` are the
   * subscription pair - one native watcher per project, many logical
   * subscriptions over it, each returning an idempotent release.
   *
   * `ackEvent` is FLOW CONTROL and is sent by PRELOAD, never by renderer code:
   * `EV.files.changed` is a push with no backpressure of its own, so a stalled
   * consumer would otherwise accumulate an unbounded IPC backlog in main. One
   * ack per `changed` batch handed to the renderer's callback; main stops
   * sending past `FILES_EVENTS_OUTSTANDING_MAX` and resumes with one `resync`.
   */
  files: {
    listChildren: "vex:files:listChildren",
    readFile: "vex:files:readFile",
    watchFile: "vex:files:watchFile",
    unwatchFile: "vex:files:unwatchFile",
    ackEvent: "vex:files:ackEvent",
    create: "vex:files:create",
    rename: "vex:files:rename",
    delete: "vex:files:delete",
    // READ-ONLY, and the only channel here whose effect is outside this app:
    // main resolves the node through the same authority chain a read uses and
    // asks the desktop to show it. It discloses a path the user is already
    // looking at, to the user, so it raises no approval of its own.
    revealInFileManager: "vex:files:revealInFileManager",
  },

  /**
   * Vex Studio's GO TO FILE surface: rank every file NAME in a project against
   * a query, from a main-side index.
   *
   * Separate from `files` rather than a sixth method on it because the two own
   * different things. `files` serves one directory, one file or one
   * subscription at a time and holds no state between calls; this holds an
   * INDEX with a lifetime - one opening of the rail's search - and its own
   * disposal rules. `releaseSession` is that lifetime's explicit end, and the
   * index owner also expires an unreleased session on a timer, so a renderer
   * that crashed cannot strand several MiB of names in main.
   *
   * A match carries a project-relative path for DISPLAY and an opaque node
   * token for opening, minted per response under the project's current epoch.
   * Nothing here reads a byte of any file: opening a match is a `files.readFile`
   * with that token, which re-derives and re-checks the path on its own.
   */
  search: {
    fileNames: "vex:search:fileNames",
    releaseSession: "vex:search:releaseSession",
  },

  // Cancellation
  cancel: "vex:cancel",
} as const;
