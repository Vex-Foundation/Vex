/**
 * `ask_user_requests` (migration 187): the questions the agent asked the user
 * in the middle of a turn, and what became of each one.
 *
 * The repo owns the row, not the meaning. `questions` and `answers` are stored
 * and returned as plain JSON; the AskUser schema parses them, and the resume
 * re-checks the answers against the stored questions before it writes anything.
 *
 * Exactly once, through two compare-and-set writes:
 *   - `settleIfPendingWith` moves a row out of `pending` once. A second answer,
 *     a skip racing the expiry sweep, a double click: all but one get `null`.
 *   - `stampResultMessageWith` records the tool result once, on the same
 *     transaction as the transcript append, so a caller that loses refuses the
 *     append by throwing and rolling back.
 *
 * Nothing here touches approvals. A settled question is a fact for the model,
 * never permission for an action.
 */

import type { PoolClient } from "pg";

import { query, queryOne } from "../client.js";
import { jsonb } from "../params.js";

export type AskUserRequestStatus =
  | "pending"
  | "answered"
  | "skipped"
  | "expired"
  | "dismissed_by_message";

/** The statuses a question can settle into. Only `answered` carries answers. */
export type AskUserSettlement =
  | { readonly status: "answered"; readonly answers: unknown }
  | { readonly status: "skipped" | "expired" | "dismissed_by_message" };

export interface AskUserRequest {
  readonly id: string;
  readonly sessionId: string;
  readonly toolCallId: string;
  /** Stored JSON, unparsed. Parse it with the AskUser schema before use. */
  readonly questions: unknown;
  readonly status: AskUserRequestStatus;
  /** Stored JSON, set only when `status` is `answered`. */
  readonly answers: unknown;
  readonly expiresAt: string;
  readonly resultMessageId: number | null;
  readonly resumeConsumedAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

const COLUMNS = `id, session_id, tool_call_id, questions, status, answers, expires_at,
  result_message_id, resume_consumed_at, created_at, updated_at`;

function iso(value: unknown): string {
  return new Date(value as string | Date).toISOString();
}

function mapRow(row: Record<string, unknown>): AskUserRequest {
  return {
    id: String(row.id),
    sessionId: String(row.session_id),
    toolCallId: String(row.tool_call_id),
    questions: row.questions,
    status: row.status as AskUserRequestStatus,
    answers: row.answers ?? null,
    expiresAt: iso(row.expires_at),
    resultMessageId: row.result_message_id === null ? null : Number(row.result_message_id),
    resumeConsumedAt: row.resume_consumed_at === null ? null : iso(row.resume_consumed_at),
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

/**
 * Record a new pending question. Runs on the caller's transaction, which holds
 * the session control lock. The one-pending-per-session index refuses a second
 * pending row even if a caller skipped its own check.
 */
export async function createWith(client: PoolClient, input: {
  readonly id: string;
  readonly sessionId: string;
  readonly toolCallId: string;
  readonly questions: unknown;
  readonly expiresAt: Date;
}): Promise<AskUserRequest> {
  const result = await client.query<Record<string, unknown>>(
    `INSERT INTO ask_user_requests (id, session_id, tool_call_id, questions, expires_at)
     VALUES ($1, $2, $3, $4::jsonb, $5)
     RETURNING ${COLUMNS}`,
    [input.id, input.sessionId, input.toolCallId, jsonb(input.questions), input.expiresAt],
  );
  const row = result.rows[0];
  if (row === undefined) throw new Error("ask_user_requests: create returned no row");
  return mapRow(row);
}

export async function getById(id: string, sessionId: string): Promise<AskUserRequest | null> {
  const row = await queryOne<Record<string, unknown>>(
    `SELECT ${COLUMNS} FROM ask_user_requests WHERE id = $1 AND session_id = $2`,
    [id, sessionId],
  );
  return row === null ? null : mapRow(row);
}

export async function getPendingForSession(sessionId: string): Promise<AskUserRequest | null> {
  const row = await queryOne<Record<string, unknown>>(
    `SELECT ${COLUMNS} FROM ask_user_requests WHERE session_id = $1 AND status = 'pending'`,
    [sessionId],
  );
  return row === null ? null : mapRow(row);
}

/** The same read on the caller's transaction, for a check made under its lock. */
export async function getPendingForSessionWith(
  client: PoolClient,
  sessionId: string,
): Promise<AskUserRequest | null> {
  const result = await client.query<Record<string, unknown>>(
    `SELECT ${COLUMNS} FROM ask_user_requests WHERE session_id = $1 AND status = 'pending'`,
    [sessionId],
  );
  const row = result.rows[0];
  return row === undefined ? null : mapRow(row);
}

/**
 * Remove a question that was never shown: the operator's Stop landed while the
 * turn was parking on it, and the call was given its one result instead.
 * Pending rows only, on the caller's transaction (the park's, under the session
 * control lock). `false` means there was no pending row to remove.
 */
export async function deletePendingWith(
  client: PoolClient,
  id: string,
  sessionId: string,
): Promise<boolean> {
  const result = await client.query(
    `DELETE FROM ask_user_requests WHERE id = $1 AND session_id = $2 AND status = 'pending'`,
    [id, sessionId],
  );
  return result.rowCount === 1;
}

/** Every question asked in a session, oldest first, for the transcript. */
export async function listForSession(sessionId: string, limit = 200): Promise<AskUserRequest[]> {
  const rows = await query<Record<string, unknown>>(
    `SELECT ${COLUMNS} FROM ask_user_requests
      WHERE session_id = $1
      ORDER BY created_at ASC, id ASC
      LIMIT $2`,
    [sessionId, limit],
  );
  return rows.map(mapRow);
}

/** Every question still waiting, across sessions, oldest first. */
export async function listAllPending(limit = 200): Promise<AskUserRequest[]> {
  const rows = await query<Record<string, unknown>>(
    `SELECT ${COLUMNS} FROM ask_user_requests
      WHERE status = 'pending'
      ORDER BY created_at ASC, id ASC
      LIMIT $1`,
    [limit],
  );
  return rows.map(mapRow);
}

/**
 * Move a pending question to its settled status, once. Returns `null` when the
 * row is not pending any more (or does not exist): someone else settled it,
 * and the caller must not write a result.
 */
export async function settleIfPendingWith(
  client: PoolClient,
  id: string,
  sessionId: string,
  settlement: AskUserSettlement,
): Promise<AskUserRequest | null> {
  const answers = settlement.status === "answered" ? jsonb(settlement.answers) : null;
  const result = await client.query<Record<string, unknown>>(
    `UPDATE ask_user_requests
        SET status = $3, answers = $4::jsonb, updated_at = NOW()
      WHERE id = $1 AND session_id = $2 AND status = 'pending'
      RETURNING ${COLUMNS}`,
    [id, sessionId, settlement.status, answers],
  );
  const row = result.rows[0];
  return row === undefined ? null : mapRow(row);
}

/**
 * Record the tool result written for a settled question, once. `false` means a
 * result is already recorded (or the row is still pending): throw from the
 * caller's transaction to roll its transcript append back.
 */
export async function stampResultMessageWith(
  client: PoolClient,
  id: string,
  sessionId: string,
  resultMessageId: number,
): Promise<boolean> {
  const result = await client.query(
    `UPDATE ask_user_requests
        SET result_message_id = $3, updated_at = NOW()
      WHERE id = $1 AND session_id = $2
        AND status <> 'pending' AND result_message_id IS NULL`,
    [id, sessionId, resultMessageId],
  );
  return result.rowCount === 1;
}

/** Mark the resumed turn as done, once. `false` means it was already marked. */
export async function markResumeConsumedWith(
  client: PoolClient,
  id: string,
  sessionId: string,
): Promise<boolean> {
  const result = await client.query(
    `UPDATE ask_user_requests
        SET resume_consumed_at = NOW(), updated_at = NOW()
      WHERE id = $1 AND session_id = $2
        AND status <> 'pending' AND resume_consumed_at IS NULL`,
    [id, sessionId],
  );
  return result.rowCount === 1;
}

/** Pending questions past their expiry, the oldest deadline first. */
export async function listOverdue(limit = 50): Promise<AskUserRequest[]> {
  const rows = await query<Record<string, unknown>>(
    `SELECT ${COLUMNS} FROM ask_user_requests
      WHERE status = 'pending' AND expires_at <= NOW()
      ORDER BY expires_at ASC, id ASC
      LIMIT $1`,
    [limit],
  );
  return rows.map(mapRow);
}

/**
 * Settled questions whose resumed turn has not completed: the durable floor
 * under the resume. A row here may or may not have its result yet; the caller
 * appends one only when `resultMessageId` is null, then dispatches the turn.
 */
export async function listOutstandingResumes(limit = 50): Promise<AskUserRequest[]> {
  const rows = await query<Record<string, unknown>>(
    `SELECT ${COLUMNS} FROM ask_user_requests
      WHERE status <> 'pending' AND resume_consumed_at IS NULL
      ORDER BY updated_at ASC, id ASC
      LIMIT $1`,
    [limit],
  );
  return rows.map(mapRow);
}
