/**
 * Vex main process entrypoint.
 *
 * Order of operations:
 *   1. Acquire single-instance lock (refuse second launch, focus existing).
 *   2. Register custom app://vex/ scheme privileges (must precede app.ready).
 *   2b. Bind the Windows app identity (AUMID) so taskbar grouping and
 *       turn-complete toasts resolve to the installed shortcut.
 *   3. Install lifecycle hooks (window-all-closed, before-quit, will-quit).
 *   4. await app.whenReady().
 *   4b. Evaluate the e2e database door (inert unless an e2e run asked for it).
 *   5. Install permission handlers (deny-all default).
 *   6. Install app://vex/ protocol handler.
 *   7. Register IPC handlers (Phase 1 surface), then arm the execution gate.
 *   8. Open main window, AT ONCE: it does not wait for the local runtime or the
 *      Studio readiness barrier. Execution is held by the gate instead.
 *   9. In the background: the bounded Studio barrier wait, then the Studio
 *      MCP host.
 *
 * Step 0, before every one of these, is the EXECUTION GATE
 * (`lifecycle/execution-gate.ts`). It is the FIRST import below and its state
 * is CLOSED when the module is evaluated, so it is installed synchronously
 * before any other module of this process runs, before any IPC handler exists
 * and before any window exists. Every agent, tool and wallet execution request
 * is refused until the local runtime is ready (`armExecutionGate`).
 */

// THE EXECUTION GATE, FIRST. See step 0 above; the ordering test
// (`lifecycle/__tests__/startup-order.test.ts`) pins this import's position.
import {
  armExecutionGate,
  closeExecutionGateForShutdown,
} from "./lifecycle/execution-gate.js";
import { recoverWalletRemovals } from "./wallet/removal-service.js";
import { reapOrphanedPtyHosts } from "./studio/pty-host-reaper.js";
import { app } from "electron";
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ELECTRON_STATE_DIR } from "./paths/config-dir.js";
import { loadProviderDotenv } from "@vex-lib/runtime-env.js";
import { probeZodLocale, registerZodLocale } from "@vex-lib/zod-locale.js";
import { configureLogger, log } from "./logger/index.js";
import { acquireSingleInstanceLock } from "./lifecycle/single-instance.js";
import { applyAppUserModelId } from "./lifecycle/app-user-model-id.js";
import { installWindowAllClosedHook } from "./lifecycle/window-all-closed.js";
import { installBeforeQuitHook } from "./lifecycle/before-quit.js";
import { installPermissionHandlers } from "./permissions.js";
import {
  installAppProtocolHandler,
  registerAppProtocolPrivileges,
} from "./protocol/app-protocol.js";
import {
  awaitStudioRuntimeReady,
  disposeStudioWriteRepairOwner,
  whenStudioRuntimeSettled,
} from "./agent/studio-settlement-bridge.js";
import { whenEngineDbReady } from "./database/engine-db-readiness.js";
import { openE2eConnectionDoor } from "./database/e2e-connection-door.js";
import { getDbConnection } from "./database/connection-state.js";
import { getRuntimeMode, resolveRuntimeMode, setRuntimeMode } from "./runtime/runtime-mode.js";
import { stopNativeRuntime } from "./runtime/native/native-runtime.js";
import { nativeStartGate } from "./runtime/migration/native-start-gate.js";
import { closeMainIpcPgPool } from "./database/main-ipc-pg-pool.js";
import { recordEventLoopWindow } from "./database/event-loop-samples-db.js";
import { startEventLoopTelemetry } from "./telemetry/event-loop-delay.js";
import { EVENT_LOOP_STALL_PROFILER, startStallProfiler } from "./telemetry/stall-profiler.js";
import { takeScryptKdfStats } from "@utils/scrypt-async.js";
import { registerAllIpcHandlers } from "./ipc/register-all.js";
import { allowVexCloudDevOverride } from "@vex-lib/vex-cloud-endpoint.js";
import {
  configureUpdater,
  removeUpdaterEventListeners,
} from "./updates/configureUpdater.js";
import { installUpdaterAutoCheck } from "./updates/autoCheck.js";
import { sweepTransientSecrets } from "./lifecycle/secret-cleanup.js";
import { globalCleanup } from "./lifecycle/cleanup-registry.js";
import { makeOrderedQuitCleanup } from "./lifecycle/ordered-quit-cleanup.js";
import { stopVexInferenceRuntime } from "./vex-cloud/runtime.js";
import {
  ORDERED_QUIT_DEADLINE_MS,
  QUIT_STAGE_SLACK_MS,
  QUIT_TASK_DEADLINE_MS,
  RUNTIME_QUIT_DEADLINE_MS,
  runQuitStage,
} from "./lifecycle/quit-stage.js";
import { STUDIO_HOST_SHUTDOWN_DEADLINE_MS } from "./studio/mcp-host/bounds.js";
import { TERMINAL_ORDERLY_SHUTDOWN_TIMEOUT_MS } from "@shared/schemas/terminal.js";
import { installEngineLogBridge } from "./agent/engine-log-bridge.js";
import { exposeAppVersionToEngine } from "./agent/engine-env.js";
import { setupCompactWorker } from "./agent/compact-worker.js";
import { setupWakeWorker } from "./agent/wake-worker.js";
import { setupUserMcpRecheckWorker } from "./agent/user-mcp-recheck-worker.js";
import { setupCompactionPreparationWorker } from "./agent/compaction-preparation-worker.js";
import { setupSyncWorker } from "./agent/sync-worker.js";
import { setupPriceAlertWorker } from "./agent/price-alert-worker.js";
import { setupWalletActivityWorker } from "./agent/wallet-activity-worker.js";
import { setupMemoryManagerWorker } from "./agent/memory-manager-worker.js";
import { setupRegimeWorker } from "./agent/regime-worker.js";
import { setupToolEmbeddingReconcileWorker } from "./agent/tool-embedding-reconcile-worker.js";
import { setupVexMarketService } from "./market/vex-market-service.js";
import { installLighterOrderCreateExecutionDeps } from "./lighter/order-create-execution.js";
import { shutdownLighterResidentSigner } from "@tools/lighter/signer-resident-runner.js";
import { installLighterKeyRegistrationCredentialPreparer } from "./lighter/key-registration-credential.js";
import { installLighterKeyRegistrationExecutor } from "./lighter/key-registration-execution.js";
import { installLighterFeeAuthorizationService } from "./lighter/fee-authorization-execution.js";
import { installLighterLeverageService } from "./lighter/leverage-execution.js";
import { shutdownLighterPublicMarkets } from "./lighter/public-market-stream.js";
import { shutdownLighterCandleStreams } from "./lighter/candle-stream.js";
import { setupStudioHostStatusBridge } from "./studio/host-status-bridge.js";
import { setupBoardLiveService } from "./market/board-live-owner.js";
import { lockSecretSession, reopenStudioHostIfSafe } from "./secrets/session.js";
import { shutdownStudioMcpHost, startStudioMcpHost } from "./studio/mcp-host.js";
import { disposeFilesDomain } from "./studio/files/files-composition.js";
import { disposeTerminalDomain } from "./studio/terminal-domain.js";
import { disposeStudioApprovalBroker } from "./studio/approval-broker.js";
import { refuseAllPendingStudioIntents } from "./studio/approval-refusals.js";
import { disposeStudioDispatchPoisonRetry } from "./secrets/session.js";
import { createMainWindow } from "./windows/main-window.js";
import { getMainWindow, setMainWindowOpener } from "./windows/main-window-ref.js";
import { installMinimalMenu } from "./menu.js";
import {
  disableSentry,
  initSentryIfConsented,
} from "./telemetry/sentry-lifecycle.js";
import { runProductionEarlyBoot } from "./secrets/vault-reset-boot.js";
import { installDesktopRpcFetch } from "./rpc/desktop-fetch.js";

/**
 * Remap Electron's userData onto CONFIG_DIR/.electron-state BEFORE any
 * code touches `app.getPath("userData")` (per Electron docs — once a path
 * is queried it caches). Shared `.env`, `keystore.json`, `.install-id`,
 * etc. live at CONFIG_DIR root; Chromium cache, the preferences store,
 * and electron-log files all nest under CONFIG_DIR/.electron-state.
 */
mkdirSync(ELECTRON_STATE_DIR, { recursive: true });
app.setPath("userData", ELECTRON_STATE_DIR);

configureLogger();

/**
 * zod's English error map is registered as a module-level side effect inside
 * `zod` itself, and zod declares `sideEffects: false`, so rolldown drops it
 * from this bundle: without an explicit call every validation failure in main
 * reads "Invalid input" instead of naming the constraint. The probe is a real
 * parse; a failure is logged and never thrown, because a degraded error
 * message must not stop the app from starting.
 */
registerZodLocale();
{
  const probe = probeZodLocale();
  if (!probe.localized) {
    log.error(
      "zod.locale.missing",
      "zod English locale did not register; validation errors will be generic",
      { marker: probe.marker, sampleMessage: probe.sampleMessage }
    );
  }
}

/**
 * Engine runtime logs (winston → stderr only) additionally forward into the
 * electron-log file sink so packaged-app failures (inference api_unreachable,
 * sync fails, stale recovery, …) are diagnosable from disk. Installed right
 * after logger init — BEFORE IPC handlers and the agent workers start — so no
 * engine code path can log before the bridge exists. One-way by design:
 * electron-log never writes back through winston (no loop).
 */
installEngineLogBridge();

/**
 * WSL2 GPU mitigation: WSLg's virtualized GPU sometimes fails Chromium's
 * command-buffer init with `kTransientFailure`. Disable hardware acceleration
 * proactively so we always render in software on WSL — non-WSL platforms
 * keep full GPU acceleration. Must run BEFORE app.whenReady().
 */
function isWSL2(): boolean {
  if (process.platform !== "linux") return false;
  try {
    const release = readFileSync("/proc/version", "utf8").toLowerCase();
    return release.includes("microsoft") || release.includes("wsl");
  } catch {
    return false;
  }
}

/**
 * Opt-in: VEX_WSL_GPU=1 keeps the GPU on WSL2 and renders through ANGLE's GL
 * backend, which reaches the Windows GPU through Mesa's D3D12 driver when the
 * shell exports GALLIUM_DRIVER=d3d12. Off by default, so the software path
 * below stays the safe default.
 */
const wslGpuOptIn = process.env.VEX_WSL_GPU === "1";

if (isWSL2() && wslGpuOptIn) {
  app.commandLine.appendSwitch("use-gl", "angle");
  app.commandLine.appendSwitch("use-angle", "gl");
  app.commandLine.appendSwitch("ignore-gpu-blocklist");
} else if (isWSL2()) {
  // Primary fix: software rendering. WSLg's vGPU produces transient
  // ContextResult::kTransientFailure on Chromium command-buffer init.
  app.disableHardwareAcceleration();
  // SwiftShader software GL is the cleanest fallback when WebGL is touched
  // (Hugeicons / motion / canvas paint). Non-WSL platforms keep full GPU.
  app.commandLine.appendSwitch("use-gl", "swiftshader");
  // NOTE: disable-gpu-sandbox intentionally NOT applied — WSLg's GPU sandbox
  // works once HW accel is off, and disabling it weakens process isolation.
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// 1. Single instance — refuse second launch
if (!acquireSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

// 2. Privileged scheme registration — must run before app.ready
registerAppProtocolPrivileges();

// 2b. Windows app identity (AUMID). Before any window and before the IPC
// surface exists, so no `vex.system.notifyTurnComplete` toast can be raised
// under the default executable-derived identity. No-op off win32.
applyAppUserModelId({
  platform: process.platform,
  setAppUserModelId: (id) => {
    app.setAppUserModelId(id);
  },
});

// 3. Lifecycle hooks
installWindowAllClosedHook();
installBeforeQuitHook();

// Secret vault: scrub the cached master password as early as we know the app
// is leaving. `before-quit` fires first; `will-quit` is the backstop in case
// `before-quit` was suppressed by an active-mission gate that later resolved.
// Both listeners are idempotent — calling `lockSecretSession()` twice is safe.
app.on("before-quit", () => {
  // Fire-and-forget: the env/password scrub inside lockSecretSession is
  // synchronous (runs before the first await), so it completes during this
  // listener; only the provider-cache reset resolves on a later microtask,
  // which is moot on a quitting process. lockSecretSession catches internally.
  //
  // The CAUSE is `vex_quit`, and it is threaded rather than defaulted. This
  // listener's own durable refusal pass races the ordered quit cleanup's pass
  // for the same rows; with the default they told two different stories about
  // one event, and whichever CAS won decided which one a reader saw.
  void lockSecretSession("vex_quit");
});
app.on("will-quit", () => {
  void lockSecretSession("vex_quit");
});

// The resident Lighter signer helper (LIGHTER_SIGNER_RESIDENT, ships off) is
// stopped once the app is truly leaving: `will-quit`, after any active-mission
// gate on `before-quit` has resolved. Synchronous and a no-op when no helper
// runs. A helper that outlives a crashed main process still ends on its own:
// its stdin closes and serve mode exits at end of input.
app.on("will-quit", () => {
  shutdownLighterResidentSigner();
});

/**
 * PROCESS DEATH, WRITTEN DOWN. Registered on `app` rather than per-window so
 * one line exists per event no matter how many windows have been created.
 *
 * A renderer that is KILLED (out of memory, a GPU fault, a crash in Chromium
 * itself) never runs a line of renderer code on the way out: no boundary
 * catches it, no `unhandledrejection` fires, the telemetry IPC is gone with the
 * process. The window simply goes blank. From the main process the death is
 * fully observable - `reason` and `exitCode` say which kind it was - and this
 * is the only place that evidence can be captured.
 *
 * `child-process-gone` covers the utility, GPU and pty-host processes on the
 * same footing: a dead pty host is why terminals stopped answering, and
 * without this it was invisible too.
 *
 * electron-log's eventLogger also notes `render-process-gone`; that line
 * carries neither the exit code nor the reason, which are the two fields that
 * separate a crash from an OOM kill from a clean teardown.
 */
app.on("render-process-gone", (_event, contents, details) => {
  log.error(
    `[process-gone] kind=renderer webContentsId=${String(contents.id)} ` +
      `reason=${details.reason} exitCode=${String(details.exitCode)}`
  );
});
app.on("child-process-gone", (_event, details) => {
  log.error(
    `[process-gone] kind=child type=${details.type} ` +
      `service=${details.serviceName ?? "none"} name=${details.name ?? "none"} ` +
      `reason=${details.reason} exitCode=${String(details.exitCode)}`
  );
});

async function initializeMainRuntime(): Promise<void> {

  const uninstallRpcFetch = installDesktopRpcFetch();
  globalCleanup.add(uninstallRpcFetch, "rpc-http-adapter");

  // 3b. E2E database door. FIRST, because everything below that can touch the
  // database (the IPC surface, the engine workers, the Studio bridges) reads
  // the connection state this may publish. Inert in a packaged build and
  // whenever `VEX_E2E_DB_PORT` + `VEX_E2E_DB_PASSWORD_FILE` are not BOTH set,
  // so an ordinary boot is unaffected. `database/e2e-connection-door.ts` owns
  // the guards.
  const closeE2eDbDoor = openE2eConnectionDoor();
  globalCleanup.add(() => {
    closeE2eDbDoor();
  }, "e2e-db-door");

  // 3b'. Local runtime mode, decided once and after the e2e door (a door's
  // database is never displaced). The native runtime is started by MAIN at
  // boot (plan D8): the window opens at once and the migrate handler joins
  // this start, so the renderer never drives it. It starts through the
  // migration gate: boot first asks whether this install's data must be moved
  // from the previous release, and starts nothing while it must (the
  // migration screen moves it, then the gate starts the runtime).
  setRuntimeMode(resolveRuntimeMode({ connectionAlreadyPublished: getDbConnection() !== null }));
  if (getRuntimeMode() === "native") {
    void nativeStartGate().boot();
  } else {
    log.warn("[main] local runtime: not started (the e2e door published this run's database)");
  }

  // 3c. Event loop delay telemetry (K-5, measurement only): p50/p99/max delay
  // and a count of perceptible stalls per window, logged and written to
  // `main_event_loop_samples` for `pnpm kairos-runtime:report`. Started this
  // early so startup stalls are measured too; its timers are unref'd.
  const stopEventLoopTelemetry = startEventLoopTelemetry({
    log: (level, line) => {
      if (level === "warn") log.warn(line);
      else log.info(line);
    },
    record: (window) => recordEventLoopWindow(window),
    // FLC-6: each line also says what the scrypt KDF cost this thread.
    takeKdfStats: takeScryptKdfStats,
  });
  globalCleanup.add(() => {
    stopEventLoopTelemetry();
  }, "event-loop-telemetry");

  // 3d. Stall attribution (FLC-8, diagnostic): samples the main thread's call
  // stack and logs one `[event-loop-stall]` line per freeze of 100 ms or more
  // with the code path that held it. Development builds only.
  const stopStallProfiler = startStallProfiler({
    enabled: EVENT_LOOP_STALL_PROFILER && !app.isPackaged,
    log: (line) => log.warn(line),
  });
  globalCleanup.add(() => {
    stopStallProfiler();
  }, "event-loop-stall-profiler");

  // 4. Security: deny-all permission handlers
  installPermissionHandlers();

  // 5. Custom protocol — renderer dist root resolved relative to main bundle
  const rendererRoot = app.isPackaged
    ? path.resolve(__dirname, "../renderer")
    : path.resolve(__dirname, "../../dist/renderer");
  installAppProtocolHandler(rendererRoot);

  // 6b. Vex Cloud host: the development override (`VEX_DEV_CLOUD_API_URL`)
  // is honoured only in an unpackaged build. Decided here, by the privileged
  // process, before any IPC or engine call can resolve the host.
  allowVexCloudDevOverride(!app.isPackaged);

  // 7. IPC surface
  const uninstallLighterOrderCreateExecutionDeps = installLighterOrderCreateExecutionDeps();
  globalCleanup.add(() => {
    uninstallLighterOrderCreateExecutionDeps();
  }, "lighter-order-create-execution-deps");
  const uninstallLighterKeyRegistrationCredentialPreparer =
    installLighterKeyRegistrationCredentialPreparer();
  globalCleanup.add(() => {
    uninstallLighterKeyRegistrationCredentialPreparer();
  }, "lighter-key-registration-credential-preparer");
  const uninstallLighterKeyRegistrationExecutor = installLighterKeyRegistrationExecutor();
  globalCleanup.add(() => {
    uninstallLighterKeyRegistrationExecutor();
  }, "lighter-key-registration-executor");
  const uninstallLighterFeeAuthorizationService = installLighterFeeAuthorizationService();
  globalCleanup.add(() => {
    uninstallLighterFeeAuthorizationService();
  }, "lighter-fee-authorization-service");
  // The user's leverage change owns ADMISSION, not the work: quit refuses a new
  // confirmation before it can reserve a nonce, while a signing window already
  // in flight keeps running and is what the updater's safe-restart gate sees.
  const uninstallLighterLeverageService = installLighterLeverageService();
  globalCleanup.add(() => {
    uninstallLighterLeverageService();
  }, "lighter-leverage-service");

  // The two public Lighter market supervisors are process-wide singletons owned
  // by their modules. Shutting them down here closes their sockets and their
  // timers, and closes ADMISSION: a subscribe that races teardown is refused
  // instead of opening a socket nothing will ever close.
  globalCleanup.add(() => {
    shutdownLighterPublicMarkets();
  }, "lighter-public-market-streams");
  globalCleanup.add(() => {
    shutdownLighterCandleStreams();
  }, "lighter-candle-streams");

  // The agent-bridge disposer is handed back rather than self-registered: it
  // drains the board read caches and the DexScreener transport, so it belongs
  // to the ORDERED quit task below, not to a concurrent globalCleanup task.
  const teardownAgentBridges = registerAllIpcHandlers();

  // 7b. ARM THE EXECUTION GATE. It has been CLOSED since this module was
  // imported; this only starts the wait that opens it. It waits for the SAME
  // two facts the Studio bridge already waits for (no new poll): the engine
  // database with this build's migrations, then the Studio readiness barrier
  // SETTLED, unbounded, so no approval can reach a dispatch while the
  // abandoned-dispatch reconciler runs. Quit closes it one way and ends the
  // wait.
  const executionGateArm = armExecutionGate({
    whenEngineDbReady: (options) => whenEngineDbReady(options),
    whenStudioRuntimeSettled,
    recoverWalletRemovals,
  });
  globalCleanup.add(() => {
    closeExecutionGateForShutdown();
    executionGateArm.abort();
  }, "execution-gate");

  // 6-updater. User-triggered updater (M13): own the electron-updater event
  // stream so the renderer's update card reflects live status. Download +
  // restart are always explicit user actions (autoDownload=false). Teardown
  // removes our listeners on quit.
  configureUpdater();
  globalCleanup.add(() => {
    removeUpdaterEventListeners();
  }, "updater-event-listeners");
  // Ambient auto-CHECK only (start + window focus + 5-minute periodic tick,
  // throttled). Surfaces a new version; never downloads.
  const stopUpdaterAutoCheck = installUpdaterAutoCheck();
  globalCleanup.add(() => {
    stopUpdaterAutoCheck();
  }, "updater-auto-check");

  // 6a. Agent integration stage 7-1: own the Track-2 compaction worker so
  // enqueued compact_jobs process into session memory. Enabled by default,
  // but idle until the vault injects OPENROUTER_API_KEY (the executor's own
  // provider gate) and the compact_jobs schema is ready (supervisor probe).
  // Started AFTER registerAllIpcHandlers so the agent bridges already exist.
  const stopCompactWorker = setupCompactWorker();

  // 6a-prep. Own the compaction-v2 preparation branch loops (summary + memory
  // chunks) so a forked preparation actually becomes appliable — otherwise it
  // sits `preparing` forever and no cutover is ever offered. Same two gates as
  // the compact worker: the supervisor waits for the compaction_preparations
  // schema, and the executor's own pre-claim gate keeps both loops idle until
  // the vault injects OPENROUTER_API_KEY / AGENT_MODEL.
  const stopCompactionPreparationWorker = setupCompactionPreparationWorker();

  // 6a-wake. Own the engine wake executor so loop_defer-scheduled paused_wake
  // mission runs actually resume (otherwise deferred autonomous missions sleep
  // forever). Like the compact worker it stays idle until the loop_wake_requests
  // schema is ready (supervisor gate) and the inference provider is configured
  // (the executor's own pre-claim OPENROUTER_API_KEY + AGENT_MODEL gate).
  const stopWakeWorker = setupWakeWorker();

  // 6a-user-mcp (F12). Re-reads the user's own MCP servers' tool lists every
  // six hours, turns off tools a server changed, and loads the snapshot of
  // tools offered to the model. Idle until the engine database is migrated.
  const stopUserMcpRecheckWorker = setupUserMcpRecheckWorker();

  // 6a-sync. Own the engine sync executor so post-mutation protocol_sync_runs
  // drain into refreshed balance/portfolio projections (otherwise every
  // mutating protocol tool enqueues a run that sits pending forever and the
  // renderer shows stale balances). Unlike compact/wake there is NO provider
  // gate — sync makes no inference calls; it does public-address network reads.
  // It stays idle until the protocol_sync_jobs schema is ready (supervisor
  // probe), independent of vault unlock (an accepted privacy trade-off; no key
  // material is touched). The engine's AgentScan reporter (invoked from this
  // executor) reads VEX_APP_VERSION from env, so it must be stamped before
  // the worker can dynamically import that code.
  exposeAppVersionToEngine();
  const stopSyncWorker = setupSyncWorker();

  // 6a-alerts. Own the engine's price alert poller (F01) so the user's alerts
  // actually fire. Like sync there is NO provider gate: it reads public
  // DexScreener prices and writes only alert rows, with no key and no signer,
  // so it keeps running while the vault is locked. It stays idle until the
  // price_alerts schema is ready (supervisor probe).
  const stopPriceAlertWorker = setupPriceAlertWorker();

  // 6a-wallets. Own the engine's followed-wallet activity poller so a followed
  // wallet's new transactions raise a notice. Same shape as the price alert
  // poller: no provider gate, no key, no signer, so it runs while locked. It
  // reads each address from its own chain's host only, and stays idle until
  // the followed_wallets schema is ready (supervisor probe).
  const stopWalletActivityWorker = setupWalletActivityWorker();

  // 6a-memory. Own the engine memory_manager executor so enqueued memory_jobs
  // (consolidate sweeps from long_memory_suggest) actually curate candidates into
  // long-term knowledge — otherwise every suggestion sits pending forever. Like
  // the compact/wake workers it stays idle until the memory_jobs schema is ready
  // (supervisor probe) and the inference provider is configured (the executor's
  // own pre-claim OPENROUTER_API_KEY + AGENT_MODEL gate). Memory is advisory only.
  const stopMemoryManagerWorker = setupMemoryManagerWorker();

  // 6a-regime. Own the engine's daily regime worker so regime_snapshots accrues
  // one market-regime classification a day (S6b) — otherwise regime-aware decay
  // permanently degrades to pure time decay. Like the other workers it stays
  // idle until the regime_snapshots schema is ready (supervisor probe); the
  // worker's own per-tick env gates (provider + Tavily/Twitter keys, injected
  // by vault unlock) keep every tick a no-op until accounts are linked. The
  // snapshot is advisory-only: it feeds memory decay/reactivation, never
  // sizing/approval/execution.
  const stopRegimeWorker = setupRegimeWorker();

  // 6a-tool-embeddings. Own the boot-time reconcile of `tool_embeddings` so
  // packaged installs refresh dense tool-discovery vectors whenever an app
  // update changes tool manifests, and orphaned rows (removed/renamed tool ids,
  // prior embedding generations) get purged. Unlike the other workers this runs
  // a finite reconcile then goes dormant; it stays idle until the
  // tool_embeddings schema is ready (supervisor probe) and retries with backoff
  // (capped per boot) on infra failure or per-tool errors. No vault/provider
  // gate here — the reconcile probes the embeddings sidecar itself and a failed
  // probe is just a retryable pass.
  const stopToolEmbeddingReconcileWorker = setupToolEmbeddingReconcileWorker();

  // 6a-market. Own the VEX market poller (T1) so the welcome-screen price
  // widget has a live snapshot to read + subscribe to. Broadcast-only (no DB,
  // no provider gate, no vault): it polls DexScreener (price and candles,
  // through the shared read seams) and Virtuals, and pushes sanitized snapshots
  // on EV.market.vex. Its
  // idempotent async stop clears every timer + drains in-flight polls on quit.
  const stopMarketService = setupVexMarketService();
  globalCleanup.add(async () => {
    await stopMarketService();
  }, "vex-market-service");

  // 6a-studio. Bridge the Studio MCP host's status transitions onto
  // EV.studio.hostStatus (B0). The host itself owns the facts and stays free of
  // Electron - its lock teardown is synchronous and must not enumerate windows
  // - so this is the one piece that broadcasts. Synchronous, idempotent stop.
  const stopStudioHostStatusBridge = setupStudioHostStatusBridge();
  globalCleanup.add(() => {
    stopStudioHostStatusBridge();
  }, "studio-host-status-bridge");

  // 6a-board-live. Own the board's LIVE lease service (T4). It polls nothing
  // until a reader turns a board's toggle on, and at most one lease exists at a
  // time. Its idempotent async stop closes every lease with `shutdown` and
  // drains the in-flight cycle BEFORE the windows go away, so a terminal event
  // is never sent into a destroyed webContents.
  const stopBoardLiveService = setupBoardLiveService();
  globalCleanup.add(async () => {
    await stopBoardLiveService();
  }, "board-live-service");

  // 6b. Register lifecycle-driven cleanup. ALL workers must drain in-flight
  // work BEFORE the local runtime's Postgres stops — and globalCleanup runs
  // tasks concurrently, so makeOrderedQuitCleanup sequences (drain workers) ->
  // runtime stop in one ordered task. Rejected stops are logged so a stuck
  // worker is diagnosable but never blocks the runtime stop or the secret
  // sweep. The sweep also runs once now, for transient secrets a prior crash
  // left behind.
  globalCleanup.add(
    makeOrderedQuitCleanup(async () => {
      // Vex Studio A3 - FIRST, and before Postgres stops: every pending Studio
      // approval is a blocked MCP call from an external coding agent, and a
      // quit must leave a terminal row rather than a pending one nobody will
      // ever decide. It runs inside the ordered task because the runtime stop
      // takes the local Postgres away, and a refusal after that has no database to
      // write to. A failure is logged by the owner and never blocks the quit.
      // Vex Studio A4a - the LISTENER and its CONNECTIONS go first, in that
      // order: stop admitting, then destroy the open sockets with the trusted
      // cause `vex_quit`. Doing it before the refusal pass means each blocked
      // call's abort names the same cause the durable refusal below records,
      // so the two cannot settle one row with two stories. Bounded by the
      // contract's 5 s deadline, so a peer that will not close cannot hold the
      // quit open.
      await runQuitStage(
        "studio-mcp-host",
        STUDIO_HOST_SHUTDOWN_DEADLINE_MS + QUIT_STAGE_SLACK_MS,
        shutdownStudioMcpHost,
      );
      // Vex Studio B2 - the pty host, inside the ordered task and BEFORE the
      // workers drain. Its `shutdownAll` is what makes the host serialize every
      // live terminal and commit its revive snapshots, and the request needs a
      // live channel to arrive on. A fire-and-forget here, or a teardown left
      // to process exit, would make snapshot durability depend on quit timing;
      // the wait is bounded by the request timeout, so a wedged host cannot
      // hold the quit open. Terminal snapshots are files, not database rows,
      // so this is unaffected by Postgres stopping later in this same task.
      await runQuitStage(
        "studio-terminal-domain",
        TERMINAL_ORDERLY_SHUTDOWN_TIMEOUT_MS + QUIT_STAGE_SLACK_MS,
        disposeTerminalDomain,
      );
      // File watchers next. They own no durable state - the filesystem is the
      // source of truth - so unlike the terminal host there is nothing to
      // commit; what this releases is the recursive OS watches and the
      // lifecycle-gate leases behind them. It follows the terminal teardown
      // because a terminal being serialized is still writing into a project
      // directory, and disposing its watcher first would emit nothing anyway.
      await runQuitStage("studio-files-domain", QUIT_TASK_DEADLINE_MS, disposeFilesDomain);
      await runQuitStage("studio-pending-refusals", QUIT_TASK_DEADLINE_MS, () =>
        refuseAllPendingStudioIntents("vex_quit"),
      );
      disposeStudioApprovalBroker();
      // The Studio fence retry is one of two remaining Studio timers with an
      // owner: it only exists while an advance is outstanding, and nothing it
      // could still do is useful once Postgres is about to stop.
      disposeStudioDispatchPoisonRetry();
      // The other one is the engine's terminal-write repair owner. It is
      // stopped HERE as well as in the bridge teardown because globalCleanup
      // runs its tasks concurrently: only inside this ordered task is it
      // guaranteed to stop before `cleanupOnQuit` takes Postgres away.
      await runQuitStage(
        "studio-write-repair-owner",
        QUIT_TASK_DEADLINE_MS,
        disposeStudioWriteRepairOwner,
      );
      // The engine workers drain CONCURRENTLY - they share no handle
      // with each other - but each one is its own named stage, so a drain
      // that will not finish says which worker it was instead of stalling
      // the whole set anonymously.
      await Promise.all([
        runQuitStage("engine-compact-worker", QUIT_TASK_DEADLINE_MS, stopCompactWorker),
        runQuitStage(
          "engine-compaction-preparation-worker",
          QUIT_TASK_DEADLINE_MS,
          stopCompactionPreparationWorker,
        ),
        runQuitStage("engine-wake-worker", QUIT_TASK_DEADLINE_MS, stopWakeWorker),
        runQuitStage("engine-user-mcp-recheck-worker", QUIT_TASK_DEADLINE_MS, stopUserMcpRecheckWorker),
        runQuitStage("engine-sync-worker", QUIT_TASK_DEADLINE_MS, stopSyncWorker),
        runQuitStage("engine-price-alert-worker", QUIT_TASK_DEADLINE_MS, stopPriceAlertWorker),
        // Before agent-bridges below: it reads through the Blockscout transport
        // the bridges dispose of.
        runQuitStage("engine-wallet-activity-worker", QUIT_TASK_DEADLINE_MS, stopWalletActivityWorker),
        runQuitStage(
          "engine-memory-manager-worker",
          QUIT_TASK_DEADLINE_MS,
          stopMemoryManagerWorker,
        ),
        runQuitStage("engine-regime-worker", QUIT_TASK_DEADLINE_MS, stopRegimeWorker),
        // The auto top-up poller: closes admission and drains an in-flight
        // deposit (decided and recorded) before Postgres stops.
        runQuitStage("vex-inference-auto-top-up", QUIT_TASK_DEADLINE_MS, stopVexInferenceRuntime),
        runQuitStage(
          "engine-tool-embedding-reconcile-worker",
          QUIT_TASK_DEADLINE_MS,
          stopToolEmbeddingReconcileWorker,
        ),
      ]);
      // LAST inside the ordered stop, and still before the runtime stop: the
      // bridges are the buses the workers above publish on, so they outlive
      // the drain; and the board read caches + DexScreener transport they own
      // must be closed before the Postgres teardown begins. The disposer
      // is memoized in `setupAgentBridges`, so this is the only execution.
      await runQuitStage("agent-bridges", QUIT_TASK_DEADLINE_MS, teardownAgentBridges);
      // The shared main-process IPC pool (K-4) closes after every reader above
      // has drained and before the runtime stops Postgres, so no pooled
      // connection is left for the server shutdown to sever.
      await runQuitStage("main-ipc-pg-pool", QUIT_TASK_DEADLINE_MS, closeMainIpcPgPool);
    }, async () => {
      // Stopping a live Postgres is the one participant that is legitimately
      // slow, so it gets the quit's largest single budget (Postgres' fast stop
      // fits the slot). An e2e door run started no runtime: its database is
      // the run's own to stop.
      await runQuitStage("native-runtime-and-secret-cleanup", RUNTIME_QUIT_DEADLINE_MS, async () => {
        if (getRuntimeMode() === "native") {
          // A data move in flight is cancelled first: it keeps its durable
          // steps for the next launch and stops the database it started.
          await nativeStartGate().shutdown();
          await stopNativeRuntime();
        }
        await sweepTransientSecrets();
      });
    }),
    "ordered-quit",
    { deadlineMs: ORDERED_QUIT_DEADLINE_MS },
  );
  void sweepTransientSecrets();

  // 6b. Sentry — honors prior opt-in if any. Idempotent + lazy-imports the
  // SDK only when consent + DSN are both present (codex v3 hard fix #2).
  // Tear-down on quit closes the transport + clears the offline queue.
  void initSentryIfConsented().catch((err) => {
    log.error("[main] initSentryIfConsented failed", err);
  });
  globalCleanup.add(async () => {
    await disableSentry();
  }, "sentry");

  // 6c. Strip the default File/Edit/View/Window menu (or replace with
  // a minimal macOS template that preserves clipboard accelerators).
  installMinimalMenu();

  // 7. Main window, AT ONCE. It used to wait here for the Studio readiness
  // barrier (bounded at 15 s), because an approval IPC handler cannot be
  // invoked before a renderer exists to invoke it. On a cold start that bound
  // was always spent: the barrier waits for the engine database, which is not
  // up before the local runtime has started and the schema has migrated. The
  // property the wait carried ("nothing dispatches while the reconciler
  // runs") is now carried by the execution gate armed above, which refuses
  // the approvals IPC (and every other execution request) until the barrier
  // has settled. While the runtime is not up the window shows the launch
  // pipeline's own starting state, and every execution request is refused,
  // typed, with nothing run.
  // Leaf modules (the price alert click) reopen the window through this,
  // never by importing the window module themselves.
  setMainWindowOpener(createMainWindow);
  await createMainWindow();

  // 7c. THE VEX STUDIO READINESS BARRIER, then the Studio MCP host, off the
  // window's critical path and in the same relative order as before.
  void startStudioHostAfterBarrier();
}

/**
 * The bounded barrier wait, then the ONE BIND.
 *
 * The listener comes up after the barrier because the executor is configured
 * by now (`registerAllIpcHandlers`), and it stays up until quit: a locked or
 * unready Vex answers a connect with a typed refusal that carries no project
 * bytes, which is the honest answer a bridge cannot derive from
 * `ECONNREFUSED`. ADMISSION starts locked regardless of what happens here. The
 * bounded wait inside never leaves Studio open: a barrier that is still
 * running when the deadline elapses keeps Studio UNREADY, and both the engine
 * preflight and `runStudioCall` refuse on that.
 *
 * A session that was unlocked before the host existed (a restored session, a
 * fast wizard, or an unlock in the window that now opens before this runs) has
 * no other site that would open admission, so `reopenStudioHostIfSafe` follows.
 * The secret-session owner still decides whether opening is safe. Never
 * throws: `awaitStudioRuntimeReady` never rejects and the host start is
 * fire-and-forget.
 */
async function startStudioHostAfterBarrier(): Promise<void> {
  await awaitStudioRuntimeReady();
  void startStudioMcpHost();
  reopenStudioHostIfSafe();
}

let bootRuntimeInitialized = false;

app.whenReady().then(async () => {
  log.info("[main] app.whenReady — initializing");

  await reapOrphanedPtyHosts();

  const disposition = await runProductionEarlyBoot(
    () => {
      // Load NON-secret runtime config only after vault-reset recovery grants
      // boot authority. Managed secrets remain in the encrypted vault.
      loadProviderDotenv();
      log.info("[main] loaded non-secret runtime config from .env");
    },
    initializeMainRuntime,
  );
  bootRuntimeInitialized = disposition === "continueBoot";
});

app.on("activate", async () => {
  if (!bootRuntimeInitialized) return;
  // macOS: re-create the main window when the dock icon is clicked after it
  // was closed. "No main window", not "no windows": the DexScreener bridge's
  // hidden window outlives it (windows/main-window-ref.ts).
  if (getMainWindow() === null) {
    await createMainWindow();
  }
});
