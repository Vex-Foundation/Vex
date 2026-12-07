/**
 * Seed default sync jobs into protocol_sync_jobs.
 *
 * One canonical periodic balance refresh (_global) + per-namespace
 * post_mutation trigger jobs. All backed by Khalani.
 */

import { execute } from "@vex-agent/db/client.js";
import logger from "@utils/logger.js";

const SYNC_JOBS = [
  // Canonical periodic full refresh - every 5 minutes
  { namespace: "_global", syncType: "balances", readToolId: "khalani.tokens.balances", strategy: "periodic", intervalSeconds: 300 },

  // Prediction settlement reconciliation - every 5 minutes
  { namespace: "_global", syncType: "prediction_settlement", readToolId: null, strategy: "periodic", intervalSeconds: 300 },

  // Agent Scan repair sweep (plan §4.1/§11.1) - re-checks pending
  // agent_activity rows by persisted tx_hash. Lookup-only; see
  // sync/agent-activity-repair.ts.
  { namespace: "_global", syncType: "agent_activity_repair", readToolId: null, strategy: "periodic", intervalSeconds: 30 },

  // Lighter deposit crash-recovery sweep - reads receipts for already-staged
  // Ethereum hashes and public Lighter account state, then performs guarded
  // local CAS updates. It never signs, sends, retries, or replaces a tx.
  { namespace: "_global", syncType: "lighter_deposit_repair", readToolId: null, strategy: "periodic", intervalSeconds: 30 },

  // Core withdrawal repair - five oldest staged intents per minute. It derives
  // bounded read authorization only when the local vault is already unlocked,
  // reads exact L2/history/Ethereum evidence, and can never sign or submit.
  { namespace: "_global", syncType: "lighter_withdrawal_repair", readToolId: null, strategy: "periodic", intervalSeconds: 60 },

  // Lighter order nonce recovery - bounded public nextNonce reads only. The
  // worker never derives account auth, unlocks the vault, signs, submits, or
  // retries an order. Five rows per five-minute run stay within the documented
  // request-weight budget; expensive account history remains user-driven.
  { namespace: "_global", syncType: "lighter_order_repair", readToolId: null, strategy: "periodic", intervalSeconds: 300 },

  // Lighter LIFECYCLE nonce recovery - the close/cancel/modify twin of the
  // order sweep. Its own periodic job because a stuck close reservation is an
  // account-wide lock (one nonce slot per account), and until now nothing
  // released it in the background - it cleared only when the user next tried to
  // trade. Bounded (five rows/run), privileged-auth disabled, expiry-gated
  // release only: it never signs, submits, or retries. 60s, faster than the
  // order sweep's 300s, because a user waiting to close a position is exactly
  // the wait this ends. See order-lifecycle-repair.ts.
  { namespace: "_global", syncType: "lighter_lifecycle_repair", readToolId: null, strategy: "periodic", intervalSeconds: 60 },

  // Lighter OCO nonce recovery - the native-OCO twin of the two sweeps above,
  // same bounded, expiry-gated, never-signs contract. See oco-order-repair.ts.
  { namespace: "_global", syncType: "lighter_oco_repair", readToolId: null, strategy: "periodic", intervalSeconds: 300 },

  // Lighter nonce-OWNER recovery for the main-process owners the three sweeps
  // above do not cover: a leverage change or a fee authorization interrupted
  // mid-sign. Their reservation locks every order on the account, and before
  // this only the Settings Reconcile button released a leverage one. Bounded
  // (five reservations/run), expiry-gated, evidence-only, no account auth; it
  // never signs, submits or retries. 60s for the same reason as the lifecycle
  // sweep. See nonce-recovery.ts.
  { namespace: "_global", syncType: "lighter_nonce_owner_repair", readToolId: null, strategy: "periodic", intervalSeconds: 60 },

  // Lighter POSITION SNAPSHOT sweep - the account-wide observation AgentScan
  // displays beside Vex-authored fills. Bounded (five scopes per sweep, the
  // remainder reported), credential-gated (a scope is observed only while this
  // install can still resolve its read-only account credential), and read-only:
  // it never signs, submits or retries. 300s, the non-urgent cadence: a
  // position is a state a user checks, not a transaction they are waiting on.
  // See sync/lighter-position-snapshot.ts.
  { namespace: "_global", syncType: "lighter_position_snapshot", readToolId: null, strategy: "periodic", intervalSeconds: 300 },

  // Phase-2 bridge order-status sweep - re-checks pending bridge logical rows by
  // provider_order_id (Khalani/Relay), independently verifies fills before
  // confirming, never ages pending→failed. Lookup-only; see
  // sync/bridge-activity-repair.ts. Cadence mirrors the Phase-1 repair sweep.
  { namespace: "_global", syncType: "bridge_activity_repair", readToolId: null, strategy: "periodic", intervalSeconds: 120 },

  // W5 (agent-scan-phase3 migration 049) - re-checks pending Solana-family
  // agent_activity rows (Jupiter swap/lend/prediction + Solana bridge legs)
  // by persisted signature, family-disjoint from the EVM repair sweep and
  // the bridge order-status sweep. Lookup-only; see
  // sync/solana-activity-repair.ts (K3). ON CONFLICT DO NOTHING makes this
  // safe to seed now even though the worker branch does not exist yet -
  // worker.ts logs "Unknown sync type" and skips until K3 lands.
  { namespace: "_global", syncType: "solana_activity_repair", readToolId: null, strategy: "periodic", intervalSeconds: 30 },

  // Launch identity sweep - completes the TOKEN IDENTITY of a create
  // that mined after the handler died, and terminalizes one later proven to
  // have reverted. The generic activity sweep cannot do this: it is status-only
  // and decodes nothing, so it would confirm the activity row and still leave
  // `launched_tokens` empty. Lookup-only, never signs; see
  // sync/launch-identity-repair.ts. Cadence mirrors the other two per-tx repair
  // sweeps (30s) - a user staring at a launch with no address is the wait this
  // ends, so it is not slowed to the bridge sweep's 120s provider cadence.
  { namespace: "_global", syncType: "launch_identity_repair", readToolId: null, strategy: "periodic", intervalSeconds: 30 },

  // pools.fun launch ATTRIBUTION retry lane - the same catch-up for the
  // pools.fun VEX badge, against a different partner and a different attest
  // string. The handler does this inline on a healthy launch; this covers the
  // app being closed, the network being down, or a partner 429/5xx. Never
  // signs, and claims no rows at all while services.poolsFunAttestApiUrl is
  // empty. See sync/pools-attribution.ts. 120s mirrors the bridge sweep's
  // provider cadence - a badge is cosmetic, so it is not given the 30s per-tx
  // repair urgency.
  { namespace: "_global", syncType: "pools_attribution", readToolId: null, strategy: "periodic", intervalSeconds: 120 },

  // Virtuals KEEPER-LAUNCH reconciliation - the only sweep in this tree that
  // waits on somebody ELSE'S transaction. A Virtuals launch takes two: Vex signs
  // `preLaunch`, and the Virtuals keeper's `launch(token)` about a minute later
  // is what makes the agent tradable and listed. When the launching handler's
  // bounded wait elapses first the intent is recorded `awaiting_keeper`
  // (migration 110) - not a failure - and this finishes it.
  //
  // IT NEVER CALLS `launch()` ITSELF, on any schedule: doing so pre-empts the
  // keeper and the platform then never indexes the agent (measured 2026-09-04,
  // token 0xd1eF7097). It also never takes a fee - owner F3 waives the launch
  // fee permanently at `awaiting_keeper`, and this sweep holds no signer.
  //
  // 30s, the per-tx repair cadence rather than the 120s badge cadence: a user
  // staring at "is my agent live yet" is exactly the wait this ends.
  { namespace: "_global", syncType: "virtuals_keeper_launch", readToolId: null, strategy: "periodic", intervalSeconds: 30 },

  // Launch FORM EXPIRY - stamps overdue `awaiting_user_form` intents
  // `expired` and resumes the agent turn parked on them. Without it an
  // unanswered form parks a turn forever. Deadline-driven and lookup-only;
  // never signs. See sync/launch-form-expiry.ts. 60s: the window is minutes
  // long, so a sub-minute cadence would only add lock traffic.
  { namespace: "_global", syncType: "launch_form_expiry", readToolId: null, strategy: "periodic", intervalSeconds: 60 },

  // Ask-user EXPIRY - settles questions left unanswered for 24 hours as
  // `expired` and continues the turn parked on them, then continues any turn a
  // settled question still owes (the durable floor after a restart). Never
  // signs, never approves. See sync/ask-user-expiry.ts. 60s, as the launch form.
  { namespace: "_global", syncType: "ask_user_expiry", readToolId: null, strategy: "periodic", intervalSeconds: 60 },

  // AgentScan reporting lane - diff-scans agent_activity into agentscan_outbox
  // and drains due rows to the AgentScan ingest API (pseudonymous; dark until
  // services.agentscanApiUrl is configured). Never signs, never blocks the
  // money path; offline just accumulates outbox rows. 30s mirrors the per-tx
  // repair cadence so a confirmed swap reaches the public feed promptly.
  // See sync/agentscan-report.ts.
  { namespace: "_global", syncType: "agentscan_report", readToolId: null, strategy: "periodic", intervalSeconds: 30 },

  // AgentScan token-ATTESTATION sweep - delivers the SAME creator signature
  // already stored for the retired launchpad's VEX badge (attest_signature,
  // migration 071) to the AgentScan attestation registry, over its own
  // keyless POST. Cloned from that lane's architecture;
  // dark until services.agentscanApiUrl is configured. Never signs, never
  // blocks the money path. 300s: an attestation badge is not latency-critical
  // (unlike the 30s per-tx repair sweeps), so 5 minutes is politeness rather
  // than urgency - matching the reporting lane's own non-urgent cadences.
  // See sync/agentscan-attest.ts.
  { namespace: "_global", syncType: "agentscan_attest", readToolId: null, strategy: "periodic", intervalSeconds: 300 },

  // Wave P - post-terminalization portfolio snapshot. ENQUEUED, never timed
  // (`intervalSeconds: null`, `post_mutation`): the fast lane and the repair
  // sweeps enqueue it the moment a transaction terminalizes, so the portfolio
  // takes a fresh, settled snapshot immediately instead of waiting up to 300s
  // for the periodic `balances` job. It re-checks the group-wide no-pending
  // guard when it runs and re-defers if another transaction is still in flight -
  // a partial snapshot group is never emitted. See sync/balance-sync.ts.
  { namespace: "_global", syncType: "balances_snapshot", readToolId: null, strategy: "post_mutation", intervalSeconds: null },

  // Per-namespace post_mutation triggers (runtime.ts capture hook finds these by namespace)
  { namespace: "khalani", syncType: "balances", readToolId: "khalani.tokens.balances", strategy: "post_mutation", intervalSeconds: null },
  { namespace: "solana", syncType: "balances", readToolId: "khalani.tokens.balances", strategy: "post_mutation", intervalSeconds: null },
  { namespace: "kyberswap", syncType: "balances", readToolId: "khalani.tokens.balances", strategy: "post_mutation", intervalSeconds: null },
  // Relay bridge post-mutation balance refresh (khalani parity, B8). The W4 sweep
  // enqueues this job by execution id on a verified pending→confirmed; this
  // post_mutation entry is the job the enqueue targets (getJobsForNamespace("relay")).
  { namespace: "relay", syncType: "balances", readToolId: "khalani.tokens.balances", strategy: "post_mutation", intervalSeconds: null },
  // Pendle trades can land on chains Khalani cannot scan; the post-mutation run
  // derives the traded chain from _tradeCapture.chain and selectively refreshes
  // it (enrich/seed) so PT balances appear immediately instead of at the next
  // periodic _global cycle.
  { namespace: "pendle", syncType: "balances", readToolId: "khalani.tokens.balances", strategy: "post_mutation", intervalSeconds: null },
];

/**
 * Seed sync jobs. Idempotent - ON CONFLICT DO NOTHING.
 */
export async function seedSyncJobs(): Promise<void> {
  let seeded = 0;
  for (const job of SYNC_JOBS) {
    const result = await execute(
      `INSERT INTO protocol_sync_jobs (namespace, sync_type, read_tool_id, strategy, interval_seconds)
       VALUES ($1, $2, $3, $4, $5) ON CONFLICT (namespace, sync_type) DO NOTHING`,
      [job.namespace, job.syncType, job.readToolId, job.strategy, job.intervalSeconds],
    );
    if (result > 0) seeded++;
  }

  if (seeded > 0) {
    logger.info("sync.seed.completed", { seeded, total: SYNC_JOBS.length });
  } else {
    logger.debug("sync.seed.up_to_date");
  }
}
