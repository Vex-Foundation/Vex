/**
 * The followed-wallet activity poller: about every 5 minutes, read each
 * followed wallet's newest transactions and raise one notice per wallet that
 * has new ones.
 *
 * One tick:
 *   1. `listDue(WALLET_LIMIT)`: never-read wallets first, then the least
 *      recently checked. Nothing followed is one cheap query and no read.
 *   2. One wallet at a time, through the reader for its chain: Solana through
 *      the genesis-checked Solana RPC (`until` the cursor), an EVM chain
 *      through its Blockscout host. The address goes to that host only.
 *   3. `countNewActivity` decides what moves: a first read stores the cursor
 *      only, an unchanged page only the check time, news a count (or "50+").
 *   4. `recordRead` writes it, moving the cursor only if it still holds the
 *      value read, with the notice in the same transaction. A failed read
 *      marks the wallet unavailable and keeps its cursor.
 *   5. Only after that write returns a NEW notice row, `emitWalletActivity`.
 *      A lost cursor race or a replayed notice announces nothing.
 *
 * Shape copied from the price alert executor: a `setTimeout` chain with one
 * tick in flight, jitter, and a `stop()` that aborts first and then drains.
 * It needs no vault, no signer and no inference, so it runs while locked. It
 * never signs, sends, trades or creates an approval.
 */

import logger from "@utils/logger.js";
import { describeFailureForLog } from "@utils/error-summary.js";
import { readBlockscoutAddressTransactions } from "@tools/blockscout/client.js";
import { transactionDirection } from "@tools/blockscout/transactions.js";
import * as walletRepo from "../db/repos/followed-wallets.js";
import type { FollowedWalletRow, WalletReadRecord } from "../db/repos/followed-wallets.js";
import { countNewActivity, type ActivityPage } from "./activity.js";
import { followableChain, type FollowableChain } from "./chains.js";
import { WALLET_LIMIT } from "./service.js";
import { createSolanaSignaturesReader, type SolanaSignaturesReader } from "./solana-signatures.js";
import { emitWalletActivity } from "./wallet-activity-bus.js";

export const WALLET_ACTIVITY_POLL_INTERVAL_MS = 5 * 60_000;
export const WALLET_ACTIVITY_POLL_JITTER_MS = 30_000;
/** The first tick, after start: soon enough that activity from while Vex was off arrives early. */
export const WALLET_ACTIVITY_FIRST_TICK_MS = 60_000;

/** One wallet's read: a page, or why there is none. */
export type WalletPageRead =
  | { readonly ok: true; readonly page: ActivityPage }
  | { readonly ok: false; readonly reason: string };

export interface WalletActivityExecutorDeps {
  readonly listDue: typeof walletRepo.listDue;
  readonly recordRead: typeof walletRepo.recordRead;
  /** The followable chain for a slug, or `null` when it is no longer offered. */
  readonly chainOf: (slug: string) => FollowableChain | null;
  readonly readEvm: (chainId: number, address: string, signal?: AbortSignal) => Promise<WalletPageRead>;
  readonly readSolana: (address: string, until: string | null, signal?: AbortSignal) => Promise<WalletPageRead>;
  readonly emit: typeof emitWalletActivity;
  readonly now: () => Date;
}

export interface WalletActivityExecutorOptions {
  readonly intervalMs?: number;
  readonly jitterMs?: number;
  readonly firstTickMs?: number;
  readonly deps?: WalletActivityExecutorDeps;
}

export interface WalletActivityExecutorHandle {
  stop(): Promise<void>;
}

/** What one tick did, for the log and the tests. */
export interface WalletActivityTickReport {
  readonly due: number;
  /** Good reads: first reads, unchanged pages and news alike. */
  readonly read: number;
  readonly unavailable: number;
  /** Notices stored and announced. */
  readonly announced: number;
  /** Writes refused because the cursor moved or the wallet was unfollowed. */
  readonly lostRaces: number;
}

/** Read a wallet's newest page from its chain's Blockscout host. */
export async function readEvmPage(chainId: number, address: string, signal?: AbortSignal): Promise<WalletPageRead> {
  const result = await readBlockscoutAddressTransactions(chainId, address, signal === undefined ? {} : { signal });
  if (result.status !== "ok") return { ok: false, reason: result.reason };
  return {
    ok: true,
    page: {
      items: result.items.map((tx) => ({
        id: tx.hash,
        pending: tx.timestamp === null,
        direction: transactionDirection(tx, address),
      })),
      hasMore: result.hasMore,
      boundedByCursor: false,
    },
  };
}

/** Read a wallet's new signatures, `until` the cursor, from the genesis-checked Solana RPC. */
export function solanaPageReader(
  reader: SolanaSignaturesReader,
): WalletActivityExecutorDeps["readSolana"] {
  return async (address, until, signal) => {
    const result = await reader.read(address, signal === undefined ? { until } : { until, signal });
    if (result.status !== "ok") return { ok: false, reason: result.reason };
    return {
      ok: true,
      page: {
        items: result.items.map((s) => ({ id: s.signature, pending: false, direction: null })),
        hasMore: result.hasMore,
        boundedByCursor: until !== null,
      },
    };
  };
}

export function buildProductionWalletActivityDeps(): WalletActivityExecutorDeps {
  return {
    listDue: walletRepo.listDue,
    recordRead: walletRepo.recordRead,
    chainOf: followableChain,
    readEvm: readEvmPage,
    readSolana: solanaPageReader(createSolanaSignaturesReader()),
    emit: emitWalletActivity,
    now: () => new Date(),
  };
}

async function readWallet(
  wallet: FollowedWalletRow,
  deps: WalletActivityExecutorDeps,
  signal: AbortSignal | undefined,
): Promise<WalletPageRead> {
  const chain = deps.chainOf(wallet.chain);
  if (chain === null) return { ok: false, reason: "chain_unavailable" };
  try {
    if (chain.source === "solana_rpc") return await deps.readSolana(wallet.address, wallet.cursor, signal);
    if (chain.chainId === null) return { ok: false, reason: "chain_unavailable" };
    return await deps.readEvm(chain.chainId, wallet.address, signal);
  } catch (err) {
    if (signal?.aborted === true) throw err;
    logger.warn("followed_wallets.read_failed", { walletId: wallet.id, chain: wallet.chain, error: describeFailureForLog(err) });
    return { ok: false, reason: "read_failed" };
  }
}

function recordFor(wallet: FollowedWalletRow, read: WalletPageRead): WalletReadRecord {
  if (!read.ok) return { kind: "unavailable", reason: read.reason.slice(0, 64) };
  const seenEmpty = wallet.cursor === null && wallet.readStatus === "ok";
  const outcome = countNewActivity(wallet.cursor, read.page, seenEmpty);
  switch (outcome.kind) {
    case "first_read":
      return { kind: "ok", cursor: outcome.cursor, activity: null };
    case "unchanged":
      return { kind: "ok", cursor: wallet.cursor, activity: null };
    case "activity":
      return {
        kind: "ok",
        cursor: outcome.latest,
        activity: { latest: outcome.latest, count: outcome.count, capped: outcome.capped, direction: outcome.direction },
      };
  }
}

/** Read every due wallet once and announce what is new. */
export async function runWalletActivityTick(
  deps: WalletActivityExecutorDeps,
  signal?: AbortSignal,
): Promise<WalletActivityTickReport> {
  const due = await deps.listDue(WALLET_LIMIT);
  let read = 0;
  let unavailable = 0;
  let announced = 0;
  let lostRaces = 0;
  // A function, not a property read: TypeScript would narrow the second check
  // from the first and miss that the read in between can abort.
  const aborted = (): boolean => signal?.aborted === true;
  for (const wallet of due) {
    if (aborted()) break;
    const page = await readWallet(wallet, deps, signal);
    if (aborted()) break;
    const record = recordFor(wallet, page);
    if (record.kind === "ok") read += 1;
    else unavailable += 1;
    const written = await deps.recordRead(wallet.id, wallet.cursor, record, deps.now());
    if (!written.recorded) {
      lostRaces += 1;
      continue;
    }
    const activity = written.activity;
    if (activity === null) continue;
    announced += 1;
    deps.emit({
      activityId: activity.id,
      walletId: activity.walletId,
      chain: activity.chain,
      chainId: activity.chainId,
      address: activity.address,
      label: activity.label,
      latest: activity.latest,
      count: activity.count,
      capped: activity.capped,
      direction: activity.direction,
      detectedAt: activity.detectedAt,
    });
  }
  return { due: due.length, read, unavailable, announced, lostRaces };
}

// ── Scheduler ──────────────────────────────────────────────────────

export function startWalletActivityExecutor(
  options: WalletActivityExecutorOptions = {},
): WalletActivityExecutorHandle {
  const intervalMs = options.intervalMs ?? WALLET_ACTIVITY_POLL_INTERVAL_MS;
  const jitterMs = options.jitterMs ?? WALLET_ACTIVITY_POLL_JITTER_MS;
  const firstTickMs = options.firstTickMs ?? WALLET_ACTIVITY_FIRST_TICK_MS;
  const deps = options.deps ?? buildProductionWalletActivityDeps();
  const aborter = new AbortController();

  let stopped = false;
  let inFlight: Promise<void> | null = null;
  let timer: NodeJS.Timeout | null = null;

  const runOne = async (): Promise<void> => {
    try {
      const report = await runWalletActivityTick(deps, aborter.signal);
      if (report.due > 0) {
        logger.info("followed_wallets.tick", {
          due: report.due,
          read: report.read,
          unavailable: report.unavailable,
          announced: report.announced,
          lostRaces: report.lostRaces,
        });
      }
    } catch (err) {
      // A tick failure never kills the loop: the next tick reads again.
      if (!aborter.signal.aborted) {
        logger.warn("followed_wallets.tick_failed", { error: describeFailureForLog(err) });
      }
    }
  };

  const schedule = (): void => {
    if (stopped) return;
    inFlight = runOne().finally(() => {
      inFlight = null;
      if (!stopped) {
        timer = setTimeout(schedule, intervalMs + Math.floor(Math.random() * (jitterMs + 1)));
      }
    });
  };

  timer = setTimeout(schedule, firstTickMs);
  logger.info("followed_wallets.executor_started", { intervalMs });

  return {
    async stop(): Promise<void> {
      stopped = true;
      if (timer) clearTimeout(timer);
      // Abort BEFORE draining: the in-flight read stops at once instead of
      // sitting out a 15 s provider deadline.
      aborter.abort();
      if (inFlight) {
        try {
          await inFlight;
        } catch {
          // Already logged inside runOne.
        }
      }
      logger.info("followed_wallets.executor_stopped");
    },
  };
}
