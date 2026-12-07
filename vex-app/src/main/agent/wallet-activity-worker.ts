/**
 * Wallet activity worker ownership (followed wallets).
 *
 * Electron main owns the engine's wallet activity poller so the user hears
 * when a followed wallet makes new transactions. The poller reads public
 * activity (a chain's Blockscout host through the Electron transport, or the
 * Solana RPC) and writes only the followed-wallet rows; it makes no inference
 * call, needs no key and touches no signer, so it has NO provider gate and
 * does not wait for the vault. Locking the vault does not stop it.
 *
 * The only start gate is this SUPERVISOR proving Postgres is reachable, the
 * migrations ran, and `followed_wallets` exists. Lifecycle mirrors
 * `price-alert-worker.ts`: tick immediately, then every
 * `SUPERVISOR_INTERVAL_MS` until the DB is ready, then start the executor
 * EXACTLY ONCE and clear the interval (the executor self-schedules
 * thereafter). `stop()` is idempotent: it clears the interval, awaits any
 * in-flight startup tick, and stops the executor if started.
 *
 * `stop()` runs as its own named stage in the worker group, which completes
 * before `agent-bridges` disposes of the Blockscout transport the poller
 * reads through, and before the Postgres teardown.
 */

import { randomUUID } from "node:crypto";
import type { WalletActivityExecutorHandle } from "@vex-agent/followed-wallets/wallet-activity-executor.js";
import { log } from "../logger/index.js";
import { probeFollowedWalletsReady } from "../database/followed-wallets-db.js";
import { ensureEngineDbUrl } from "../database/engine-db-readiness.js";
import { migrationsApplied } from "../database/migrations-applied.js";

const SUPERVISOR_INTERVAL_MS = 30_000;

export interface WalletActivityWorkerDeps {
  /** Point the engine pool at local Postgres; `{ ok }` gates start. */
  readonly ensureDbUrl: (
    correlationId: string,
  ) => Promise<{ readonly ok: boolean }>;
  /** Prove Postgres reachable + `followed_wallets` migrated before starting. */
  readonly probeReady: () => Promise<boolean>;
  /** Start the engine's wallet activity poller (narrow dynamic import by default). */
  readonly startExecutor: () => Promise<WalletActivityExecutorHandle>;
  /** Supervisor poll cadence (test override). */
  readonly intervalMs: number;
}

async function defaultStartExecutor(): Promise<WalletActivityExecutorHandle> {
  // Narrow import, not the engine barrel. `startWalletActivityExecutor` is
  // synchronous; the async wrapper keeps the dep type `() => Promise<...>`.
  const { startWalletActivityExecutor } = await import("@vex-agent/followed-wallets/wallet-activity-executor.js");
  return startWalletActivityExecutor();
}

/**
 * Start the supervised wallet activity worker. Returns an idempotent async `stop`
 * for the ordered quit cleanup. Deps are injectable for tests.
 */
export function setupWalletActivityWorker(
  deps: Partial<WalletActivityWorkerDeps> = {},
): () => Promise<void> {
  const intervalMs = deps.intervalMs ?? SUPERVISOR_INTERVAL_MS;
  const ensureDbUrl =
    deps.ensureDbUrl ??
    ((correlationId: string) => ensureEngineDbUrl(correlationId));
  const probeReady = deps.probeReady ?? probeFollowedWalletsReady;
  const startExecutor = deps.startExecutor ?? defaultStartExecutor;

  let stopped = false;
  let started = false;
  let handle: WalletActivityExecutorHandle | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  let inFlightTick: Promise<void> | null = null;
  const loggedWaitReasons = new Set<string>();

  const clearTimer = (): void => {
    if (timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  };

  const warnWaitingOnce = (reason: string): void => {
    if (loggedWaitReasons.has(reason)) return;
    loggedWaitReasons.add(reason);
    log.info(`[wallet-activity-worker] waiting to start: ${reason}`);
  };

  const tick = async (): Promise<void> => {
    if (stopped || started) return;

    const dbUrl = await ensureDbUrl(`wallet-activity-worker-supervisor-${randomUUID()}`);
    if (stopped || started) return;
    if (!dbUrl.ok) {
      warnWaitingOnce("database url unavailable");
      return;
    }

    if (!migrationsApplied()) {
      warnWaitingOnce("migrations pending");
      return;
    }

    const ready = await probeReady();
    if (stopped || started) return;
    if (!ready) {
      warnWaitingOnce("followed_wallets schema not ready");
      return;
    }

    const live = await startExecutor();
    started = true;
    clearTimer();
    // stop() may have raced in during `startExecutor`'s await: tear down the
    // poller just created so quit never leaves a live worker.
    if (stopped) {
      await live.stop();
      return;
    }
    handle = live;
    log.info("[wallet-activity-worker] wallet activity poller started");
  };

  const scheduleTick = (): void => {
    if (stopped || started || inFlightTick !== null) return;
    inFlightTick = tick()
      .catch((err) => {
        log.warn("[wallet-activity-worker] supervisor tick failed", err);
      })
      .finally(() => {
        inFlightTick = null;
      });
  };

  scheduleTick();
  timer = setInterval(scheduleTick, intervalMs);

  return async function stop(): Promise<void> {
    stopped = true;
    clearTimer();
    if (inFlightTick !== null) {
      try {
        await inFlightTick;
      } catch {
        // already logged in scheduleTick
      }
    }
    if (handle !== null) {
      const live = handle;
      handle = null;
      await live.stop();
    }
  };
}
