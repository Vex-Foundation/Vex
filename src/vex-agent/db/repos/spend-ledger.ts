/**
 * The rolling 24-hour spend ledger behind Full access's spending limits
 * (migration 193, contract `vex-app/docs/SPEND_LIMITS.md` rule 5).
 *
 * ADMISSION IS ONE TRANSACTION. {@link withSpendAdmissionLock} opens a
 * transaction and takes ONE global advisory transaction lock before anything
 * is read, so the guard's read of the limits, its sum of the last 24 hours and
 * its insert of the reservation happen as one step. Two actions that reach
 * admission together serialize on the lock: the second one sees the first
 * one's reservation and only the total that fits the daily limit proceeds.
 * The precedent is `admitLighterCapitalCommitment`.
 *
 * A RESERVATION NEVER LEAKS. Success commits it, failure or refusal releases
 * it, and a reservation a crash left open keeps counting until `expires_at`,
 * 24 hours after it was made, when the next admission releases it under the
 * same lock. Counting a stranded row for a day is the safe direction: it only
 * tightens.
 *
 * Every insert and update signals `notifySpendChanged` AFTER the change is
 * durable, so the usage meter never reads ahead of the database.
 */

import { randomUUID } from "node:crypto";
import { executeWith, getPool, queryOneWith, withTransaction, type Executor } from "../client.js";
import { notifySpendChanged } from "./spend-changes.js";
// Type-only: the limits repo imports this module at runtime, never the reverse.
import type { SpendLimitsRow } from "./spend-limits.js";

export interface SpendLedgerActor {
  readonly sessionId: string;
  readonly missionRunId: string | null;
  readonly projectId: string | null;
}

export type SpendLedgerStatus = "reserved" | "committed" | "released";

export interface ReserveSpendInput {
  readonly actor: SpendLedgerActor;
  readonly toolName: string;
  readonly actionKind: string;
  /** US dollars, already rounded UP to the cent by the caller. */
  readonly usd: number;
}

/** What a locked admission can do inside its transaction. */
export interface SpendAdmissionTx {
  /** The person's limits, read inside the lock. */
  readLimits(): Promise<SpendLimitsRow>;
  /** Release the reservations that outlived `expires_at`. Returns how many. */
  expireOpenReservations(): Promise<number>;
  /** Reserved (not expired) plus committed spend over the last 24 hours. */
  usedLast24hUsd(): Promise<number>;
  /** Insert a `reserved` row and return its id. */
  reserve(input: ReserveSpendInput): Promise<string>;
}

/** The advisory lock key. One namespace, one key: the limits are global. */
const SPEND_LOCK_NAMESPACE = "vex-spend-limits";

/**
 * Run `fn` inside one transaction that holds the spend admission lock. The
 * lock is transaction-scoped, so COMMIT or ROLLBACK releases it and a throw
 * between the sum and the insert cannot strand it.
 */
export async function withSpendAdmissionLock<T>(
  readLimits: (exec: Executor) => Promise<SpendLimitsRow>,
  fn: (tx: SpendAdmissionTx) => Promise<T>,
): Promise<T> {
  let changed = false;
  const result = await withTransaction(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [SPEND_LOCK_NAMESPACE]);
    const tx: SpendAdmissionTx = {
      readLimits: () => readLimits(client),
      expireOpenReservations: async () => {
        const n = await expireOpenSpendReservationsWith(client);
        if (n > 0) changed = true;
        return n;
      },
      usedLast24hUsd: () => usedLast24hUsdWith(client),
      reserve: async (input) => {
        const id = await reserveSpendWith(client, input);
        changed = true;
        return id;
      },
    };
    return fn(tx);
  });
  if (changed) notifySpendChanged();
  return result;
}

export async function expireOpenSpendReservationsWith(exec: Executor): Promise<number> {
  return executeWith(
    exec,
    `UPDATE spend_ledger
        SET status = 'released', settled_at = NOW()
      WHERE status = 'reserved' AND expires_at <= NOW()`,
  );
}

/**
 * The rolling 24-hour total in USD: every row admitted in the last 24 hours
 * that did not fail. An open reservation counts until it expires; with
 * `expires_at` at creation plus 24 hours that is the same window, and the
 * second clause keeps it right if the two ever differ.
 */
export async function usedLast24hUsdWith(exec: Executor): Promise<number> {
  const row = await queryOneWith<{ readonly used: string | null }>(
    exec,
    `SELECT COALESCE(SUM(usd), 0)::text AS used
       FROM spend_ledger
      WHERE created_at > NOW() - INTERVAL '24 hours'
        AND (status = 'committed' OR (status = 'reserved' AND expires_at > NOW()))`,
  );
  const used = Number(row?.used ?? "0");
  if (!Number.isFinite(used) || used < 0) {
    throw new Error("The spend ledger total is not a valid amount.");
  }
  return used;
}

export async function reserveSpendWith(exec: Executor, input: ReserveSpendInput): Promise<string> {
  if (!Number.isFinite(input.usd) || input.usd < 0) {
    throw new Error("A spend reservation needs a finite, non-negative USD amount.");
  }
  if (input.actor.sessionId.length === 0) {
    throw new Error("A spend reservation needs the session that made it.");
  }
  const id = randomUUID();
  const row = await queryOneWith<{ readonly id: string }>(
    exec,
    `INSERT INTO spend_ledger
       (id, session_id, mission_run_id, project_id, tool_name, action_kind, usd, status)
     VALUES ($1, $2, $3, $4, $5, $6, $7::numeric, 'reserved')
     RETURNING id`,
    [
      id,
      input.actor.sessionId,
      input.actor.missionRunId,
      input.actor.projectId,
      clip(input.toolName),
      clip(input.actionKind),
      input.usd.toFixed(2),
    ],
  );
  if (row === null) throw new Error("The spend reservation was not recorded.");
  return row.id;
}

/**
 * Settle one reservation. Only a row still `reserved` moves; settling twice,
 * or settling a row the expiry already released, is a no-op that returns
 * false. Never throws for an unknown id.
 */
export async function settleSpendReservation(
  reservationId: string,
  outcome: "committed" | "released",
): Promise<boolean> {
  if (!/^[0-9a-f-]{36}$/i.test(reservationId)) return false;
  const n = await executeWith(
    getPool(),
    `UPDATE spend_ledger
        SET status = $2, settled_at = NOW()
      WHERE id = $1::uuid AND status = 'reserved'`,
    [reservationId, outcome],
  );
  if (n > 0) notifySpendChanged();
  return n > 0;
}

function clip(value: string): string {
  const trimmed = value.trim();
  const safe = trimmed.length === 0 ? "unknown" : trimmed;
  return safe.length > 200 ? safe.slice(0, 200) : safe;
}
