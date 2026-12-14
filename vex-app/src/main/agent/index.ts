/**
 * Main-process agent-integration bridges — orchestrator.
 *
 * Each puzzle adds bridges here (transcript event spine in puzzle 02,
 * runtime control + BugReportSink in puzzle 03, mission contract in
 * puzzle 04, etc.). `setupAgentBridges` is the single entry point that
 * `register-all.ts` wires into `globalCleanup` so the teardowns flow
 * through the same lifecycle path as IPC handlers.
 */

import { setBugReportSink, resetBugReportSink } from "@vex-agent/engine/support/bug-report-registry.js";
import { registerBlockscoutTransport } from "@tools/blockscout/transport.js";
import { registerDexScreenerTransport } from "@tools/dexscreener/transport.js";
import { createBlockscoutBridgeTransport } from "../blockscout-bridge/index.js";
import { createDexScreenerBridgeTransport } from "../dexscreener-bridge/index.js";
import { mountBoardDetailsService } from "../market/board-details-service.js";
import { mountBoardSparklineService } from "../market/board-sparkline-service.js";
import { mountBoardChartService } from "../market/board-chart-service.js";
import { mountBoardSpotlightService } from "../market/board-spotlight-service.js";
import { mountBoardLiveScheduler } from "../market/board-live-scheduler.js";
import {
  mountBoardIconService,
  mountLaunchImageByteResolver,
} from "../images/index.js";
import { createAgentBugReportSink } from "../support/agent-bug-report-sink.js";
import { setupCompactionPreparationBridge } from "./compaction-preparation-bridge.js";
import { setupControlBridge } from "./control-bridge.js";
import { setupErrorBridge } from "./error-bridge.js";
import { setupInferenceNoticeBridge } from "./inference-notice-bridge.js";
import { setupLaunchFormBridge } from "./launch-form-bridge.js";
import { setupLighterSetupBridge } from "./lighter-setup-bridge.js";
import { setupActivityProgressBridge } from "./activity-progress-bridge.js";
import { setupActivityResolvedBridge } from "./activity-resolved-bridge.js";
import { setupAskUserBridge } from "./ask-user-bridge.js";
import { setupMissionUpdateBridge } from "./mission-update-bridge.js";
import { setupNeedsYouBridge } from "./needs-you-bridge.js";
import { setupPriceAlertBridge } from "./price-alert-bridge.js";
import { setupWalletActivityBridge } from "./wallet-activity-bridge.js";
import { setupSpendLimitsBridge } from "./spend-limits-bridge.js";
import { setupStreamBridge } from "./stream-bridge.js";
import { setupStudioSettlementBridge } from "./studio-settlement-bridge.js";
import { setupTranscriptBridge } from "./transcript-bridge.js";
import { registerUserMcpTokenReader } from "@vex-agent/user-mcp/token-reader.js";
import { readUserMcpTokenFromVault } from "../secrets/user-mcp-token.js";

/**
 * Mount every agent-side bridge and return a single teardown that
 * unsubscribes all of them, and which the caller may await. Order does
 * not matter BETWEEN bridges - they are independent subscribers on
 * disjoint event buses - but it does matter INSIDE the DexScreener
 * teardown, where the board icon service must finish draining before
 * the bridge whose transport it borrows is disposed. Cleanup restores
 * the engine `BugReportSink` to the no-op default so test runs don't
 * inherit a stale sink from a previous main lifecycle.
 */
export function setupAgentBridges(): () => Promise<void> {
  const teardowns: Array<() => void | Promise<void>> = [];

  teardowns.push(setupTranscriptBridge());
  teardowns.push(setupControlBridge());
  // Puzzle 09 — ephemeral, sanitized token/tool/usage stream preview.
  teardowns.push(setupStreamBridge());
  // Error channel — bounded failure codes for turns, missions, wakes,
  // compact jobs and approval resumes. Without it these die in a log.
  teardowns.push(setupErrorBridge());
  // D16: the Vex Cloud `max_tokens` clamp, shown on the session's turn.
  teardowns.push(setupInferenceNoticeBridge());
  // Mission surface push — replaces the draft/diff/approval discovery polls.
  teardowns.push(setupMissionUpdateBridge());
  // F12: the engine reads a user MCP server's bearer token from the vault
  // through this seam, once per call, and fails closed without it.
  teardowns.push(registerUserMcpTokenReader(readUserMcpTokenFromVault));
  // Compaction v2 — committed `compaction_preparations` transitions, so the
  // apply button reflects readiness on push rather than on a fast poll.
  teardowns.push(setupCompactionPreparationBridge());
  // Trench Express §C3b — the agent asked the user to launch a token. Without
  // this push the drafted form is visible only as text in the transcript.
  teardowns.push(setupLaunchFormBridge());
  // Ask-user: the agent asked the user a question, or one was settled. The
  // question card and Needs you re-read on this signal.
  teardowns.push(setupAskUserBridge());
  // First-time Lighter trading setup moves out of the agent loop and into the
  // existing deterministic desktop modal.
  teardowns.push(setupLighterSetupBridge());
  // Wave P — a pending transaction terminalized. Without this push the Agent
  // Scan feed and the portfolio only notice on their next poll.
  teardowns.push(setupActivityResolvedBridge());
  // OD-7 — a pending transaction was OBSERVED and is still pending. Its sibling
  // above fires only at the END; without this one the 5 s observation cadence
  // was invisible to the renderer, which polls at 60 s.
  teardowns.push(setupActivityProgressBridge());
  // Vex Studio A3 - a Studio approval settled or was refused. Without this
  // bridge the external coding agent's blocked call would wait out its whole
  // expiry even though the answer is already durable.
  teardowns.push(setupStudioSettlementBridge());
  // F01 - a price alert fired. The in-app notice and, with no window focused,
  // an OS notification; without it a fired alert waits for the next page read.
  teardowns.push(setupPriceAlertBridge());
  // A followed wallet made new transactions: the in-app notice and, with no
  // window focused, an OS notification.
  teardowns.push(setupWalletActivityBridge());
  // Spending limits for Full access: a fresh view to every window after a
  // limits change or a ledger change, at most once every 250ms.
  teardowns.push(setupSpendLimitsBridge());
  // Vex needs you: a system notification when an approval, a question or a
  // stopped mission starts waiting while Vex is in the background, the
  // expiry warning, and the Needs you count on the app icon.
  teardowns.push(setupNeedsYouBridge());

  // Puzzle 03 — install the production BugReportSink for engine emit
  // points (turn-loop / wake / compact). Teardown resets to noop.
  setBugReportSink(createAgentBugReportSink());
  teardowns.push(() => {
    resetBugReportSink();
  });

  // Trench image locker (C2b) — register the main-owned byte resolver so a
  // launch can read the image the user pre-staged. Without this the seam
  // throws by name and every autonomous launch fails closed: correct, but
  // the locker would be inert.
  teardowns.push(mountLaunchImageByteResolver());

  // Blockscout bridge - claim the operation-specific transport slot used to
  // enumerate ERC-20 identities on local chains that have a Blockscout
  // instance (Robinhood 4663, Arc 5042). The handle opens no request eagerly.
  // Teardown closes admission by unregistering first, then aborts and drains
  // every request that was already admitted.
  const blockscoutBridge = createBlockscoutBridgeTransport();
  const unregisterBlockscout = registerBlockscoutTransport(
    blockscoutBridge.transport,
  );
  teardowns.push(async () => {
    unregisterBlockscout();
    await blockscoutBridge.dispose();
  });

  // DexScreener site bridge - claim the single transport slot so the 18
  // dexscreener tools reach the gated site hosts through Chromium instead of
  // the degraded public-API fallback. Lazy inside: the session and hidden
  // window materialize on first use, so an app that never asks DexScreener
  // anything pays nothing here. Unregister BEFORE dispose so no request can
  // route into a bridge that is tearing down.
  const dexScreenerBridge = createDexScreenerBridgeTransport();
  const unregisterDexScreener = registerDexScreenerTransport(
    dexScreenerBridge.transport,
  );

  // Board token icons - the renderer's `data:` URLs for board card logos. It
  // borrows the bridge's OWN `httpGet` rather than opening a second fetch path,
  // so the host allowlist, the header policy and the streaming byte bound are
  // the bridge's in both cases. Mounted here, and torn down below BEFORE the
  // bridge it borrows from, so no icon fetch can outlive its transport.
  const unmountBoardIcons = mountBoardIconService(dexScreenerBridge.transport.httpGet);


  // Board details - the contract-safety, holder and liquidity-lock read behind
  // the safety chip. It routes through the REGISTERED transport slot rather
  // than a borrowed fetcher, because the endpoint modules it calls
  // (`fetchPairDetails`, `resolvePairSubject`) take a transport, so it is
  // mounted after the slot is claimed and drained before the slot is released.
  const unmountBoardDetails = mountBoardDetailsService();

  // Board sparklines and the board-wide scheduler. Both route through the
  // REGISTERED transport slot, so both are mounted after the slot is claimed
  // and drained before it is released.
  const unmountBoardSparkline = mountBoardSparklineService();
  const unmountBoardScheduler = mountBoardLiveScheduler();

  // The spotlight chart's candle poll. Same rule as the two above: it routes
  // through the REGISTERED transport slot, so it is mounted after the slot is
  // claimed and drained before the slot is released. Its teardown is AWAITED
  // below - the read cache behind it closes admission, aborts and then drains,
  // and dropping that promise would let a bars fetch outlive the bridge.
  const unmountBoardChart = mountBoardChartService();

  // The spotlight's own reads - top traders, momentum, other pools, narratives,
  // context and the trade tape. Same rule again: registered transport slot, so
  // mounted after the slot is claimed and drained before it is released. It is
  // mounted HERE and not lazily on first IPC because every spotlight handler
  // answers `not_mounted` when the process slot is empty, which in a packaged
  // build is a permanent refusal rather than a transient one.
  const unmountBoardSpotlight = mountBoardSpotlightService();

  // AWAITED, not fired and forgotten. Unmounting closes admission and drains
  // the fetches that are still running ON THIS BRIDGE'S TRANSPORT; only once
  // those drains have settled may the bridge itself be disposed. The other two
  // steps keep their original order: unregister the transport slot before
  // disposing the bridge behind it.
  teardowns.push(async () => {
    await unmountBoardIcons();
    await unmountBoardDetails();
    await unmountBoardSparkline();
    await unmountBoardChart();
    await unmountBoardSpotlight();
    await unmountBoardScheduler();
    unregisterDexScreener();
    dexScreenerBridge.dispose();
  });

  // Sequential rather than concurrent, because the ordering inside the teardown
  // above is the point of it. `await` inside the try also catches a rejected
  // async teardown, so one bad disposer still cannot poison the rest.
  //
  // MEMOIZED: the disposer body runs exactly once no matter how many callers
  // invoke it or how they interleave. A second caller joins the first drain
  // instead of re-running disposals against already-torn-down handles.
  let pendingTeardown: Promise<void> | undefined;
  return () => {
    pendingTeardown ??= (async () => {
      for (const teardown of teardowns) {
        try {
          await teardown();
        } catch {
          // a misbehaving teardown must not poison the others
        }
      }
    })();
    return pendingTeardown;
  };
}
