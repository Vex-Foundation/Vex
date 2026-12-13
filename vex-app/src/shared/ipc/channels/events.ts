/**
 * Event channel name constants (main -> renderer push). The DB stays the
 * source of truth for every event: payloads are refresh/preview signals,
 * never canonical state.
 */

export const EV = {
  secrets: {
    lockRequested: "vex:event:secrets:lockRequested",
  },
  system: {
    logLine: "vex:event:system:logLine",
    resume: "vex:event:system:resume",
    /**
     * Every change of the native runtime's start (`NativeRuntimeStatus`),
     * broadcast; download progress is throttled in main. A late screen reads
     * `CH.system.runtimeStatus` too and keeps whichever has the higher seq.
     */
    runtimeProgress: "vex:event:system:runtimeProgress",
    /**
     * Every progress event of a data move (`RuntimeMigrationProgress`). A
     * screen joining a move in flight is sent the latest one directly.
     */
    runtimeMigrationProgress: "vex:event:system:runtimeMigrationProgress",
    /**
     * A click on the "Vex needs you" system notification
     * (`NeedsYouOpenEvent`): main has brought the window forward, and the
     * renderer opens the item it names, or the Needs you page. Ids only.
     */
    openNeedsYou: "vex:event:system:openNeedsYou",
  },
  database: {
    migrateProgress: "vex:event:database:migrateProgress",
  },
  /**
   * Live VEX market snapshot (T1). Main's market service broadcasts a
   * fully-composed, sanitized `VexMarketSnapshot` after each successful poll
   * (and re-broadcasts last-good data with `stale: true` when the newest price
   * poll fails). Payload is validated with `vexMarketSnapshotSchema` at the
   * preload boundary; the DB is not involved (the cache is in-memory).
   */
  market: {
    vex: "vex:event:market:vex",
  },
  lighterTrading: {
    deskPrepareProgress: "vex:event:lighter:deskPrepareProgress",
    candleSnapshot: "vex:event:lighter:candleSnapshot",
    candleUpdate: "vex:event:lighter:candleUpdate",
    candleStatus: "vex:event:lighter:candleStatus",
    publicBook: "vex:event:lighter:publicBook",
    publicTrades: "vex:event:lighter:publicTrades",
    publicStats: "vex:event:lighter:publicStats",
    publicMarketStatus: "vex:event:lighter:publicMarketStatus",
    accountActivity: "vex:event:lighter:accountActivity",
  },

  /**
   * Vex Studio MCP host status (stage B0). Main's host publishes a
   * `StudioHostStatus` at every lifecycle transition: start publication, an
   * established connection claimed or released, either capacity refusal, the
   * lock teardown, and quit.
   *
   * BOUNDED CODES AND COUNTS ONLY. The payload never carries the endpoint path
   * or pipe name - that is the address of a privileged local listener - and
   * never carries the readiness barrier's prose cause or a bind error's text;
   * see `@shared/schemas/studio.js`. Identical consecutive payloads are
   * coalesced by the publisher, so a burst of connects emits one update per
   * distinct state. Validated with `studioHostStatusSchema` at the preload
   * boundary; the DB is not involved (the host's state is in-memory).
   */
  studio: {
    hostStatus: "vex:event:studio:hostStatus",
  },

  /**
   * Board live lease events (ticks, degradation, terminal close).
   *
   * Unlike every other channel here, this one is NOT a broadcast: main sends it
   * to the single window that owns the lease, because a lease is owned rather
   * than observed. The payload is validated with `boardLiveEventSchema` at the
   * preload boundary and an off-contract payload is dropped before it reaches
   * the renderer. Nothing durable is involved: a lease exists only while the
   * reader holds the toggle on.
   */
  board: {
    live: "vex:event:board:live",
  },
  updater: {
    // Full `UpdateStatus` discriminated union pushed on every updater state
    // transition (checking → available → downloading → downloaded → … |
    // error | blockedByOperation). Main is the source of truth; the payload
    // is sanitized (versions + bounded progress + safe summary only).
    status: "vex:event:updater:status",
  },
  /**
   * Engine spine (agent integration puzzle 2 + puzzle 3).
   *
   *  - `transcriptAppend` (puzzle 02) fires after every committed
   *    `messages` INSERT — renderer invalidates the matching session's
   *    TanStack query prefix and re-fetches DTOs through
   *    `messages.getTail`.
   *  - `controlState` (puzzle 03) fires after a committed runtime
   *    control transition (pause/stop/resume/lease change). Payload is
   *    a signal; renderer invalidates the session's runtime state
   *    query. Lease metadata is bounded to `leaseActive` +
   *    `leaseExpiresAt` — owner IDs are internal runtime state.
   *  - `streamDelta` (puzzle 09) fires once per provider chunk during a
   *    turn as an EPHEMERAL, sanitized preview (token text, tool-call
   *    status WITHOUT raw args, usage, done, error). The renderer replaces
   *    it with the persisted message DTO on `transcriptAppend`.
   *  - `error` fires when a turn, mission, wake, compact job or approval
   *    resume FAILS. Before it, background failures died in a log and a
   *    provider 429 reached the user as "Unable to process the message".
   *    Payload is BOUNDED CODES ONLY — category, error type/class, status,
   *    retry hint. Never provider prose: `errorMessage` / `stop_summary`
   *    stay server-side, the same doctrine that keeps
   *    `memory_jobs.last_error` out of every DTO.
   *  - `missionUpdate` fires after a committed change to the mission
   *    surface (draft patch, readiness flip, contract acceptance, approval
   *    enqueue) so those surfaces stop discovering state by polling.
   *  - `compactionPreparation` (compaction v2) fires after a COMMITTED
   *    `compaction_preparations` transition. Payload is METADATA ONLY —
   *    session id, the closed status enum, a `summaryReady` boolean and a
   *    correlation id. The frozen corpus and the model-authored summary the
   *    row carries never cross; the renderer re-reads
   *    `compaction.getPreparation` on the signal.
   *
   * DB remains source of truth for all six — events are refresh/preview
   * signals, never canonical state.
   */
  /**
   * The agent asked the user to launch a token (§C3b).
   *
   * `formRequested` fires after `pools.launch_request_form` has COMMITTED an
   * `awaiting_user_form` intent and parked the turn. Payload is IDS ONLY — the
   * renderer opens the modal by re-reading `poolsLaunch.getAwaiting`, so no
   * token name, symbol or amount rides this channel.
   *
   * It is a SEPARATE channel from `EV.engine.controlState` on purpose: a chat
   * session has no run to park, so the control-state event never fires for a
   * chat-mode launch request and the dialog would open for missions only.
   */
  launch: {
    formRequested: "vex:event:launch:formRequested",
  },
  /**
   * The agent asked the user a question, or a question was settled (answered,
   * skipped, expired, or dismissed by a typed message). Fires after the row's
   * transaction has COMMITTED. Payload is IDS ONLY: the renderer re-reads
   * `askUser.list` / `askUser.listPending`, so no model-written question text
   * rides this channel. Its own channel, never the launch form's.
   */
  askUser: {
    changed: "vex:event:questions:changed",
  },
  /**
   * A pending transaction reached a terminal status (Wave P).
   *
   * Payload is IDS ONLY — the renderer invalidates its Agent Scan / portfolio
   * queries and re-reads, with the DB as source of truth. No amount, tx hash or
   * token identity rides this channel.
   *
   * Emitted only AFTER the terminalizing CAS has committed, so a renderer that
   * re-reads on this signal never observes the pre-terminal row.
   */
  portfolio: {
    activityResolved: "vex:event:portfolio:activityResolved",
    /**
     * A pending row was OBSERVED and is STILL pending (OD-7). Same ids-only
     * posture; it additionally carries the observation's reason and the row's
     * CURRENT check interval, neither of which the renderer can derive.
     */
    activityProgress: "vex:event:portfolio:activityProgress",
  },
  /**
   * Watchlist and price alerts (F01).
   *
   * `priceAlertFired` carries one fired alert, broadcast to every window AFTER
   * the engine's single-shot claim has committed, validated with
   * `priceAlertFiredEventSchema` at both boundaries. The renderer raises the
   * in-app notice and re-reads the watchlist.
   *
   * `openWatchlist` has no payload: main sends it when the user clicks the OS
   * notification, after it has focused or recreated the window, and the
   * renderer opens the Watchlist page.
   */
  alerts: {
    priceAlertFired: "vex:event:alerts:priceAlertFired",
    openWatchlist: "vex:event:alerts:openWatchlist",
  },
  /**
   * Followed wallets. `activity` carries one notice, broadcast to every window
   * AFTER the poller's write stored it, validated with
   * `walletActivityEventSchema` at both boundaries. The renderer raises the
   * in-app notice and re-reads the list; a click on the OS notification opens
   * the Watchlist through `alerts.openWatchlist`.
   */
  followedWallets: {
    activity: "vex:event:wallets:followedActivity",
  },
  /**
   * Spending limits for Full access. `spendLimitsChanged` carries the fresh
   * `SpendLimitsView`, broadcast to every window after any change to the
   * limits or Pause all and after any ledger change that moves
   * `usedLast24hUsd`, at most once every 250ms. Validated with
   * `spendLimitsViewSchema` at both boundaries; the DB stays the truth.
   */
  settings: {
    spendLimitsChanged: "vex:event:settings:spendLimitsChanged",
  },
  /**
   * Vex Studio terminals (stage B2).
   *
   * `port` is NOT an ordinary event: it is the channel main uses to TRANSFER a
   * `MessagePort` into a window's preload, alongside the one-shot nonce that
   * correlates it with the `terminal.acquirePort` reply. Its payload therefore
   * carries a nonce and nothing else - the port itself rides the transfer list,
   * where the renderer can never reach it, because only preload owns the port
   * object and the renderer sees domain methods.
   *
   * `availability` is the terminal subsystem's own honest state, including the
   * durable "unavailable" a spent restart cap produces.
   *
   * `terminalsLost` is what an UNEXPECTED pty-host termination looks like from
   * the renderer. Every pty in that process died with it, and the data-plane
   * port they were reported over died too - so the `exit` events the renderer
   * would ordinarily receive can never arrive. Without this event the tabs sit
   * there looking alive, accepting keystrokes that go nowhere. It carries the
   * ids main had recorded, so the renderer can mark exactly those dead and
   * offer to revive from the last snapshot.
   */
  terminal: {
    port: "vex:event:terminal:port",
    availability: "vex:event:terminal:availability",
    terminalsLost: "vex:event:terminal:terminalsLost",
  },
  /**
   * Vex Studio project files (stage B3a).
   *
   * NOT a broadcast: main sends to the single window that owns the
   * subscription, because a file subscription is owned rather than observed -
   * the same posture as `EV.board.live`.
   *
   * The payload is a DISCRIMINATED UNION (`changed` | `resync` | `status`),
   * validated with `filesEventSchema` at the preload boundary. Nothing durable
   * is involved: the filesystem is the source of truth and a `resync` is main
   * telling the consumer to go read it again.
   */
  files: {
    changed: "vex:event:files:changed",
  },
  /**
   * Background approve (Kairos K-2 B2, `APPROVAL_DISPATCH_BACKGROUND`, default
   * off). When on, a desk approve answers with `executionStatus: "dispatching"`
   * once its dispatch slot is committed, and this channel carries what the
   * awaited reply would have carried: `dispatching` at the claim, then ONE
   * terminal `settled` (the exact `ApprovalActionResult`) or `failed` (the
   * reply's public error message). Broadcast to every window; validated with
   * `approvalDispatchEventSchema` at the preload boundary. Never emitted while
   * the switch is off.
   */
  approvals: {
    dispatch: "vex:event:approvals:dispatch",
  },
  engine: {
    transcriptAppend: "vex:event:engine:transcriptAppend",
    controlState: "vex:event:engine:controlState",
    streamDelta: "vex:event:engine:streamDelta",
    error: "vex:event:engine:error",
    missionUpdate: "vex:event:engine:missionUpdate",
    compactionPreparation: "vex:event:engine:compactionPreparation",
    lighterSetupRequested: "vex:event:engine:lighterSetupRequested",
    /**
     * A request ran, but not as asked, and the user must be told: the Vex
     * Cloud D16 `max_tokens` clamp. Validated with
     * `inferenceNoticeEventSchema` at the preload boundary.
     */
    inferenceNotice: "vex:event:engine:inferenceNotice",
    /**
     * F12: the recheck turned some of a user MCP server's tools off because
     * the server changed them, or the server stopped answering. Validated with
     * `userMcpChangedEventSchema` at the preload boundary.
     */
    userMcpChanged: "vex:event:engine:userMcpChanged",
  },
} as const;
