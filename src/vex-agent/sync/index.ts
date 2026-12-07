/**
 * Sync module public API.
 *
 * initSync() — call on boot (after migrations).
 * syncTick() — call periodically from engine (every 60s).
 */

import { seedSyncJobs } from "./seed.js";
import { fullBalanceSync, type FullSyncResult } from "./balance-sync.js";
import { drainPendingRuns } from "./worker.js";
import * as syncRepo from "@vex-agent/db/repos/sync.js";
import logger from "@utils/logger.js";

/**
 * Initialize sync pipeline on boot.
 *
 * Order matters:
 * 1. Seed jobs (idempotent)
 * 2. Drain pending runs from previous process (selective, no snapshot)
 * 3. Full balance sync + authoritative startup snapshot
 */
/**
 * SWITCH `LIGHTER_STARTUP_RETIRE_STALE_INTENTS` (deps override
 * `retireStaleLighterIntents` on {@link InitSyncOptions}).
 *
 * ON: the startup sync first finalizes approved Lighter create intents whose
 * consent expired before they reserved a nonce
 * (`retireExpiredLighterOrdersBeforeReservation`, `order-repair.ts`). Only a
 * row with no nonce reservation, no signature and no send attempt is touched;
 * nothing is resent. OFF (`false`) skips that call entirely, which is the
 * startup sync before the finalizer existed.
 */
export const LIGHTER_STARTUP_RETIRE_STALE_INTENTS = true;

export interface InitSyncOptions {
  /** Overrides {@link LIGHTER_STARTUP_RETIRE_STALE_INTENTS}; absent uses the constant. */
  readonly retireStaleLighterIntents?: boolean;
  /**
   * The RUNNING fast-lane registry's active-lane count, injected by the caller
   * that owns the handle (`startSyncExecutor`). It is what makes the re-arm
   * report lanes ACCEPTED rather than candidates emitted — the registry may
   * decline a candidate under its cap or its per-row dedup.
   */
  readonly activeLaneCount?: () => number;
}

export async function initSync(options: InitSyncOptions = {}): Promise<void> {
  logger.info("sync.init.starting");

  // 1. Seed default sync jobs
  await seedSyncJobs();

  // 2. Drain backlog from previous run (avoids double-snapshot)
  const backlog = await drainPendingRuns();
  if (backlog.processed > 0) {
    logger.info("sync.init.backlog_drained", { processed: backlog.processed });
  }

  // 3. Reconcile unresolved Lighter deposits immediately on startup. This is
  //    evidence-only crash recovery: receipt/account reads plus guarded local
  //    state updates, with no signer or transaction submission path.
  try {
    const { repairUnresolvedLighterDeposits } = await import("./lighter-deposit-repair.js");
    const lighterDeposits = await repairUnresolvedLighterDeposits();
    if (lighterDeposits.examined > 0 || lighterDeposits.errors > 0) {
      logger.info("sync.init.lighter_deposit_repair", {
        examined: lighterDeposits.examined,
        advanced: lighterDeposits.advanced,
        awaiting: lighterDeposits.awaiting,
        errors: lighterDeposits.errors,
      });
    }
  } catch (err) {
    logger.warn("sync.init.lighter_deposit_repair_failed", {
      error: err instanceof Error ? err.message : String(err),
    });
  }

  // Evidence-only Core withdrawal recovery. A locked vault is reported as an
  // awaiting state; this path never unlocks it, signs, submits, or retries.
  try {
    const { repairUnresolvedLighterWithdrawals } = await import("./lighter-withdrawal-repair.js");
    const withdrawals = await repairUnresolvedLighterWithdrawals();
    if (withdrawals.examined > 0 || withdrawals.errors > 0) {
      logger.info("sync.init.lighter_withdrawal_repair", withdrawals);
    }
  } catch (err) {
    logger.warn("sync.init.lighter_withdrawal_repair_failed", {
      error: err instanceof Error ? err.message : String(err),
    });
  }

  // 4. Reconcile unresolved Lighter order nonce reservations on startup. This
  //    bounded background path uses public nextNonce evidence only: no vault
  //    unlock, account-auth derivation, signing, submission, or blind retry.
  try {
    const {
      repairUnresolvedLighterOrdersInBackground,
      retireExpiredLighterOrdersBeforeReservation,
    } = await import("@vex-agent/tools/protocols/lighter/order-repair.js");
    // Approved orders whose consent expired before they reserved a nonce are
    // finalized first: they provably never left Vex, so nothing is resent.
    if (options.retireStaleLighterIntents ?? LIGHTER_STARTUP_RETIRE_STALE_INTENTS) {
      const expiredBeforeReservation = await retireExpiredLighterOrdersBeforeReservation();
      if (expiredBeforeReservation.retired > 0 || expiredBeforeReservation.failed) {
        logger.info("sync.init.lighter_order_expired_before_reservation", {
          retired: expiredBeforeReservation.retired,
          failed: expiredBeforeReservation.failed,
        });
      }
    }
    const lighterOrders = await repairUnresolvedLighterOrdersInBackground();
    if (lighterOrders.examined > 0 || lighterOrders.errors > 0) {
      logger.info("sync.init.lighter_order_repair", {
        examined: lighterOrders.examined,
        advanced: lighterOrders.advanced,
        awaiting: lighterOrders.awaiting,
        degraded: lighterOrders.degraded,
        errors: lighterOrders.errors,
      });
    }
  } catch (err) {
    logger.warn("sync.init.lighter_order_repair_failed", {
      error: err instanceof Error ? err.message : String(err),
    });
  }

  // 4b. Reconcile unresolved Lighter LIFECYCLE (close/cancel/modify) and OCO
  //     nonce reservations on startup, the same bounded public-evidence path.
  //     A close reservation orphaned by a crash is an account-wide lock, so
  //     releasing it as the app reopens clears trading before the user retries.
  try {
    const { repairUnresolvedLighterOrderLifecyclesInBackground } = await import(
      "@vex-agent/tools/protocols/lighter/order-lifecycle-repair.js"
    );
    const lighterLifecycles = await repairUnresolvedLighterOrderLifecyclesInBackground();
    if (lighterLifecycles.examined > 0 || lighterLifecycles.errors > 0) {
      logger.info("sync.init.lighter_lifecycle_repair", {
        examined: lighterLifecycles.examined,
        advanced: lighterLifecycles.advanced,
        awaiting: lighterLifecycles.awaiting,
        degraded: lighterLifecycles.degraded,
        errors: lighterLifecycles.errors,
      });
    }
  } catch (err) {
    logger.warn("sync.init.lighter_lifecycle_repair_failed", {
      error: err instanceof Error ? err.message : String(err),
    });
  }
  try {
    const { repairUnresolvedLighterOcoInBackground } = await import(
      "@vex-agent/tools/protocols/lighter/oco-order-repair.js"
    );
    const lighterOco = await repairUnresolvedLighterOcoInBackground();
    if (lighterOco.examined > 0 || lighterOco.errors > 0) {
      logger.info("sync.init.lighter_oco_repair", {
        examined: lighterOco.examined,
        advanced: lighterOco.advanced,
        awaiting: lighterOco.awaiting,
        degraded: lighterOco.degraded,
        errors: lighterOco.errors,
      });
    }
  } catch (err) {
    logger.warn("sync.init.lighter_oco_repair_failed", {
      error: err instanceof Error ? err.message : String(err),
    });
  }
  //     And the main-process owners (leverage change, fee authorization): a
  //     reservation one of them left behind at quit locks every order on the
  //     account, so it is released as the app reopens once provably expired.
  try {
    const { recoverLighterForeignNonceOwnersInBackground } = await import(
      "@vex-agent/tools/protocols/lighter/nonce-recovery.js"
    );
    const nonceOwners = await recoverLighterForeignNonceOwnersInBackground();
    if (nonceOwners.examined > 0 || nonceOwners.errors > 0) {
      logger.info("sync.init.lighter_nonce_owner_repair", { ...nonceOwners });
    }
  } catch (err) {
    logger.warn("sync.init.lighter_nonce_owner_repair_failed", {
      error: err instanceof Error ? err.message : String(err),
    });
  }

  // 5. Re-arm fast lanes for rows that were in flight when the process died.
  //    Before the snapshot: a crash-recovered row is exactly the kind the
  //    snapshot guard must see as still pending.
  try {
    const { rearmPendingFastLanes } = await import("./fast-lane.js");
    await rearmPendingFastLanes(options.activeLaneCount);
  } catch (err) {
    logger.warn("sync.init.fast_lane_rearm_failed", {
      error: err instanceof Error ? err.message : String(err),
    });
  }

  // 6. Authoritative startup full sync + snapshot
  try {
    const result = await fullBalanceSync({ snapshot: "always" });
    logger.info("sync.init.completed", {
      totalUsd: result.totalUsd.toFixed(2),
      wallets: result.wallets.length,
      snapshots: result.snapshots.length,
      snapshotGroupId: result.snapshotGroupId,
    });
  } catch (err) {
    logger.error("sync.init.balance_sync_failed", {
      error: err instanceof Error ? err.message : String(err),
    });
    // Don't throw — agent should still start even if balance sync fails
  }
}

/**
 * Periodic sync tick — called by engine every ~60s.
 *
 * 0. Recover stranded wallet-transaction intents (lane-independent)
 * 1. Drain any pending post-mutation runs
 * 2. Check if periodic jobs are due (balances, prediction_settlement, etc.)
 */
export async function syncTick(): Promise<void> {
  // 0. CRASH RECOVERY for stranded wallet-transaction intents (T4a/T4b).
  //
  // OWNED HERE, not by a lane. It used to run inside the EVM activity sweep,
  // which made a FAMILY-AGNOSTIC recovery conditional on the EVM lane being
  // enabled: with only the Solana lane running, a Solana intent left
  // `consuming` by a dead handler was never recovered. It qualifies for the
  // always-on tick precisely because it is lane-independent - no chain access,
  // no claim, no family predicate; it reads linked `consuming` intents whose
  // handler is provably gone and splits them on whether a signed hash was ever
  // staged, under the session control lock and a status CAS, so running it once
  // per tick is idempotent and safe beside any lane.
  //
  // It is deliberately NOT a new `sync_jobs` row: a periodic job type needs a
  // seed row to fire at all, and a recovery that silently does nothing because
  // its row was never seeded is the exact failure this change removes.
  //
  // Its own scan failures are already swallowed and logged inside; this guard
  // covers the pool being unavailable, so a recovery outage never stops the
  // rest of the tick.
  try {
    const { recoverStrandedTransactionIntents } = await import(
      "./wallet-transaction-intent-settlement.js"
    );
    await recoverStrandedTransactionIntents();
  } catch (err) {
    logger.warn("sync.tick.stranded_intent_recovery_failed", {
      error: err instanceof Error ? err.message : String(err),
    });
  }

  // The wrap lane's own stranded recovery. It is a SEPARATE intent table with
  // its own scan, so the sweep above cannot see it - and without this call a
  // crash after the wrap claim leaves a `consuming` row forever, blocking the
  // compaction money-state gate on a session nothing is executing. Guarded
  // independently so a wrap-side outage never stops the rest of the tick.
  try {
    const { recoverStrandedWrapIntents } = await import("./wallet-wrap-intent-settlement.js");
    await recoverStrandedWrapIntents();
  } catch (err) {
    logger.warn("sync.tick.stranded_wrap_recovery_failed", {
      error: err instanceof Error ? err.message : String(err),
    });
  }

  // 1. Drain post-mutation runs
  const drain = await drainPendingRuns();

  // 2. Check all periodic jobs
  const periodicJobs = (await syncRepo.getAllJobs()).filter(
    j => j.strategy === "periodic" && j.namespace === "_global",
  );

  for (const job of periodicJobs) {
    const intervalMs = (job.intervalSeconds ?? 300) * 1000;

    const lastRun = await syncRepo.getLastCompletedRun(job.id);
    const lastRunAge = lastRun?.endedAt
      ? Date.now() - new Date(lastRun.endedAt).getTime()
      : Infinity;

    if (lastRunAge <= intervalMs) continue;

    try {
      if (job.syncType === "balances") {
        const result = await fullBalanceSync({ snapshot: "when-settled" });
        const runId = await syncRepo.enqueueRun(job.id);
        await syncRepo.completeRun(runId, { periodic: true, totalUsd: result.totalUsd }, result.wallets.reduce((s, w) => s + w.tokensUpdated, 0));
      } else if (job.syncType === "prediction_settlement") {
        const { reconcilePredictionSettlements } = await import("./prediction-settlement-sync.js");
        const settlementResult = await reconcilePredictionSettlements();
        const runId = await syncRepo.enqueueRun(job.id);
        await syncRepo.completeRun(runId, { ...settlementResult }, settlementResult.closed);
      } else if (job.syncType === "agent_activity_repair") {
        const { repairPendingActivity, buildProductionRepairDeps } = await import("./agent-activity-repair.js");
        const repairResult = await repairPendingActivity(
          buildProductionRepairDeps(),
          { includeAuxiliaryState: true },
        );
        // STAGE F, on the same driver: a row this sweep (or a handler) confirmed
        // STATUS-ONLY still owes the user its executed amounts. Same job, because
        // it is the same question one step later — "did it settle" and "what did
        // it settle for" — and a separate job type would need its own seed row to
        // do the identical work at the identical cadence.
        const { repairMissingExecutedAmounts, buildProductionAmountFallbackDeps } =
          await import("./executed-amount-fallback.js");
        const amountResult = await repairMissingExecutedAmounts(
          buildProductionAmountFallbackDeps(),
        );
        const runId = await syncRepo.enqueueRun(job.id);
        await syncRepo.completeRun(
          runId,
          { ...repairResult, amounts: { ...amountResult }, periodic: true },
          repairResult.confirmed + repairResult.failed + amountResult.filled
            + (repairResult.nonceReservations?.terminalized ?? 0),
        );
      } else if (job.syncType === "lighter_deposit_repair") {
        const { repairUnresolvedLighterDeposits } = await import("./lighter-deposit-repair.js");
        const repairResult = await repairUnresolvedLighterDeposits();
        const runId = await syncRepo.enqueueRun(job.id);
        await syncRepo.completeRun(
          runId,
          { ...repairResult, periodic: true },
          repairResult.advanced,
        );
      } else if (job.syncType === "lighter_withdrawal_repair") {
        const { repairUnresolvedLighterWithdrawals } = await import("./lighter-withdrawal-repair.js");
        const repairResult = await repairUnresolvedLighterWithdrawals();
        const runId = await syncRepo.enqueueRun(job.id);
        await syncRepo.completeRun(runId, { ...repairResult, periodic: true }, repairResult.advanced);
      } else if (job.syncType === "lighter_order_repair") {
        const { repairUnresolvedLighterOrdersInBackground } = await import(
          "@vex-agent/tools/protocols/lighter/order-repair.js"
        );
        const repairResult = await repairUnresolvedLighterOrdersInBackground();
        const runId = await syncRepo.enqueueRun(job.id);
        await syncRepo.completeRun(
          runId,
          {
            examined: repairResult.examined,
            advanced: repairResult.advanced,
            awaiting: repairResult.awaiting,
            degraded: repairResult.degraded,
            errors: repairResult.errors,
            periodic: true,
          },
          repairResult.advanced,
        );
      } else if (job.syncType === "lighter_lifecycle_repair") {
        const { repairUnresolvedLighterOrderLifecyclesInBackground } = await import(
          "@vex-agent/tools/protocols/lighter/order-lifecycle-repair.js"
        );
        const repairResult = await repairUnresolvedLighterOrderLifecyclesInBackground();
        const runId = await syncRepo.enqueueRun(job.id);
        await syncRepo.completeRun(
          runId,
          {
            examined: repairResult.examined,
            advanced: repairResult.advanced,
            awaiting: repairResult.awaiting,
            degraded: repairResult.degraded,
            errors: repairResult.errors,
            periodic: true,
          },
          repairResult.advanced,
        );
      } else if (job.syncType === "lighter_oco_repair") {
        const { repairUnresolvedLighterOcoInBackground } = await import(
          "@vex-agent/tools/protocols/lighter/oco-order-repair.js"
        );
        const repairResult = await repairUnresolvedLighterOcoInBackground();
        const runId = await syncRepo.enqueueRun(job.id);
        await syncRepo.completeRun(
          runId,
          {
            examined: repairResult.examined,
            advanced: repairResult.advanced,
            awaiting: repairResult.awaiting,
            degraded: repairResult.degraded,
            errors: repairResult.errors,
            periodic: true,
          },
          repairResult.advanced,
        );
      } else if (job.syncType === "lighter_nonce_owner_repair") {
        const { recoverLighterForeignNonceOwnersInBackground } = await import(
          "@vex-agent/tools/protocols/lighter/nonce-recovery.js"
        );
        const repairResult = await recoverLighterForeignNonceOwnersInBackground();
        const runId = await syncRepo.enqueueRun(job.id);
        await syncRepo.completeRun(runId, { ...repairResult, periodic: true }, repairResult.advanced);
      } else if (job.syncType === "lighter_position_snapshot") {
        const { snapshotLighterPositions } = await import("./lighter-position-snapshot.js");
        const snapshotResult = await snapshotLighterPositions();
        const runId = await syncRepo.enqueueRun(job.id);
        await syncRepo.completeRun(runId, { ...snapshotResult, periodic: true }, snapshotResult.observed);
      } else if (job.syncType === "bridge_activity_repair") {
        // C1 fix (Batch 4 closure) — this periodic job was seeded (seed.ts)
        // and dispatched on-demand (worker.ts's drainPendingRuns/processNextRun)
        // but never had a syncTick() branch, so its own 120s periodic timer
        // never actually fired it. Mirrors the "agent_activity_repair" branch
        // above exactly.
        const { repairPendingBridges, buildProductionBridgeRepairDeps } = await import("./bridge-activity-repair.js");
        const bridgeResult = await repairPendingBridges(buildProductionBridgeRepairDeps());
        const runId = await syncRepo.enqueueRun(job.id);
        await syncRepo.completeRun(
          runId,
          { ...bridgeResult, periodic: true },
          bridgeResult.confirmed + bridgeResult.failed,
        );
      } else if (job.syncType === "solana_activity_repair") {
        // W5 (migration 049, K3) — periodic driver for the Solana activity
        // sweep, mirroring the "agent_activity_repair" branch above exactly.
        const { repairPendingSolanaActivity, buildProductionSolanaRepairDeps } = await import("./solana-activity-repair.js");
        const solanaResult = await repairPendingSolanaActivity(buildProductionSolanaRepairDeps());
        const runId = await syncRepo.enqueueRun(job.id);
        await syncRepo.completeRun(
          runId,
          { ...solanaResult, periodic: true },
          solanaResult.confirmed + solanaResult.failed,
        );
      } else if (job.syncType === "launch_identity_repair") {
        // Launch identity sweep - seeded (seed.ts) and dispatched by
        // worker.ts; this is its periodic driver, mirroring the branch above
        // exactly. Omitting it is the C1 defect the bridge sweep already hit:
        // the job's own timer fires nothing and the omission is silent.
        const { repairLaunchIdentities, buildProductionLaunchRepairDeps } = await import("./launch-identity-repair.js");
        const launchResult = await repairLaunchIdentities(buildProductionLaunchRepairDeps());
        const runId = await syncRepo.enqueueRun(job.id);
        await syncRepo.completeRun(
          runId,
          { ...launchResult, periodic: true },
          launchResult.repaired + launchResult.failed + launchResult.awaitingKeeper,
        );
      } else if (job.syncType === "pools_attribution") {
        // pools.fun attribution retry lane - periodic driver, mirroring the
        // branch above exactly. Omitting it is the silent C1 defect the bridge
        // sweep hit. Keyless POST only; holds no signer.
        const { attributePoolsLaunches } = await import("./pools-attribution.js");
        const { buildProductionPoolsAttributionDeps } = await import("./pools-attribution-production-deps.js");
        const poolsResult = await attributePoolsLaunches(buildProductionPoolsAttributionDeps());
        const runId = await syncRepo.enqueueRun(job.id);
        await syncRepo.completeRun(
          runId,
          { ...poolsResult, periodic: true },
          poolsResult.attributed,
        );
      } else if (job.syncType === "virtuals_keeper_launch") {
        // Virtuals keeper-launch reconciliation - periodic driver, mirroring
        // the branch above exactly. THIS IS THE THIRD registration site, and
        // omitting it is the silent C1 defect the bridge sweep hit: the job
        // seeds, the worker dispatches it, and the timer fires nothing.
        //
        // Read-only on chain. It NEVER calls launch() - doing so pre-empts the
        // venue keeper and the platform then never indexes the agent (measured
        // 2026-09-04) - and it never takes a fee, because owner F3 waived it
        // permanently when the launch was recorded awaiting_keeper.
        const { reconcileVirtualsKeeperLaunches } = await import("./virtuals-keeper-launch.js");
        const { buildProductionVirtualsKeeperSweepDeps } = await import(
          "./virtuals-keeper-launch-production-deps.js"
        );
        const keeperResult = await reconcileVirtualsKeeperLaunches(buildProductionVirtualsKeeperSweepDeps());
        const runId = await syncRepo.enqueueRun(job.id);
        await syncRepo.completeRun(
          runId,
          { ...keeperResult, periodic: true },
          keeperResult.launched + keeperResult.cancelled,
        );
      } else if (job.syncType === "launch_form_expiry") {
        const { expireOverdueLaunchForms } = await import("./launch-form-expiry.js");
        const expiryResult = await expireOverdueLaunchForms();
        const runId = await syncRepo.enqueueRun(job.id);
        await syncRepo.completeRun(runId, { ...expiryResult, periodic: true }, expiryResult.expired);
      } else if (job.syncType === "ask_user_expiry") {
        const { expireOverdueAskUserQuestions } = await import("./ask-user-expiry.js");
        const askUserResult = await expireOverdueAskUserQuestions();
        const runId = await syncRepo.enqueueRun(job.id);
        await syncRepo.completeRun(runId, { ...askUserResult, periodic: true }, askUserResult.expired);
      } else if (job.syncType === "agentscan_report") {
        // AgentScan reporting lane — periodic driver, mirroring the branch
        // above exactly. Omitting it is the silent C1 defect the bridge sweep
        // hit. Keyless telemetry POST only; never signs, never money-path.
        const { runAgentscanReport, buildProductionAgentscanReporterDeps } = await import("./agentscan-report.js");
        const reportResult = await runAgentscanReport(buildProductionAgentscanReporterDeps());
        const runId = await syncRepo.enqueueRun(job.id);
        await syncRepo.completeRun(runId, { ...reportResult, periodic: true }, reportResult.sent);
      } else if (job.syncType === "agentscan_attest") {
        // AgentScan token-attestation sweep — periodic driver, mirroring the
        // branch above exactly. Omitting it is the silent C1 defect the
        // bridge sweep hit. Keyless telemetry POST only; never signs, never
        // money-path.
        const { runAgentscanAttest, buildProductionAgentscanAttestDeps } = await import("./agentscan-attest.js");
        const attestResult = await runAgentscanAttest(buildProductionAgentscanAttestDeps());
        const runId = await syncRepo.enqueueRun(job.id);
        await syncRepo.completeRun(runId, { ...attestResult, periodic: true }, attestResult.attested);
      } else {
        logger.debug("sync.tick.unknown_periodic", { syncType: job.syncType });
      }
    } catch (err) {
      logger.warn("sync.tick.periodic_failed", {
        syncType: job.syncType,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
}

/**
 * The user-initiated portfolio refresh (Wave P).
 *
 * `snapshot: "always"`: a user pressing refresh means "record what is true right
 * now", the same authoritative intent as the startup snapshot.
 *
 * SINGLE-FLIGHT NOW LIVES AT THE `fullBalanceSync` BOUNDARY ITSELF
 * (`balance-sync/single-flight.ts`), not here. A mutex on this function alone
 * guarded exactly one of five callers: startup, the periodic `balances` job and
 * both sync-worker branches called `fullBalanceSync` directly, so a manual
 * refresh could still overlap a background run and mint a second competing
 * snapshot group. Because `"always"` may not adopt a `"when-settled"` run's
 * possibly-suppressed snapshot, this caller QUEUES behind such a run rather than
 * joining it — see that module's doc.
 */
export async function refreshPortfolioNow(): Promise<FullSyncResult> {
  return fullBalanceSync({ snapshot: "always" });
}

export type { FullSyncResult } from "./balance-sync.js";
export { fullBalanceSync, selectiveBalanceSync } from "./balance-sync.js";
export { drainPendingRuns } from "./worker.js";
export { seedSyncJobs } from "./seed.js";
