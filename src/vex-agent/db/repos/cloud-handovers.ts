/**
 * Missions continued in VEX Cloud (migration 194).
 *
 * A blocking row keeps its mission's whole family from running here: what it
 * was renewed from, and everything renewed from any of those. Only `engine/mission/cloud-handover.ts` inserts one, inside
 * the transaction that proves the mission quiet.
 */

import type { PoolClient } from "pg";
import { execute, getPool, queryOneWith, type Executor } from "../client.js";

export type CloudHandoverState = "sending" | "offered" | "started" | "withdrawn" | "released";
export type BlockingHandoverState = Extract<CloudHandoverState, "sending" | "offered" | "started">;

export interface BlockingHandover {
  readonly id: string;
  /** The mission that was sent: the one asked about, or another of its family. */
  readonly missionId: string;
  readonly sessionId: string;
  readonly linkId: string;
  readonly requestKey: string;
  /** The exact sending, only while `sending`. */
  readonly requestText: string | null;
  readonly state: BlockingHandoverState;
}

/**
 * The row that keeps this mission from running here, or null. It walks the
 * renewals both ways; `UNION` drops a mission already seen, so it ends even
 * if they went in a circle.
 */
export async function findBlockingHandover(
  missionId: string,
  executor: Executor = getPool(),
): Promise<BlockingHandover | null> {
  return queryOneWith<BlockingHandover>(
    executor,
    `WITH RECURSIVE family(id) AS (
       SELECT $1::text
       UNION
       SELECT next.id FROM family CROSS JOIN LATERAL (
         SELECT m.renewed_from_mission_id AS id FROM missions m
          WHERE m.id = family.id AND m.renewed_from_mission_id IS NOT NULL
         UNION ALL
         SELECT m.id FROM missions m WHERE m.renewed_from_mission_id = family.id
       ) next
     )
     SELECT h.id, h.mission_id AS "missionId", h.session_id AS "sessionId", h.link_id AS "linkId",
            h.request_key AS "requestKey", h.request_text AS "requestText", h.state
       FROM cloud_handovers h JOIN family ON family.id = h.mission_id
      WHERE h.state IN ('sending', 'offered', 'started')
      ORDER BY (h.state = 'started') DESC, h.created_at DESC
      LIMIT 1`,
    [missionId],
  );
}

export interface NewHandover {
  readonly missionId: string;
  readonly missionRunId: string;
  readonly sessionId: string;
  readonly linkId: string;
  readonly requestKey: string;
  readonly requestText: string;
}

export async function insertSendingHandover(client: PoolClient, row: NewHandover): Promise<void> {
  await client.query(
    `INSERT INTO cloud_handovers (mission_id, mission_run_id, session_id, link_id, request_key, request_text)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [row.missionId, row.missionRunId, row.sessionId, row.linkId, row.requestKey, row.requestText],
  );
}

/**
 * Moves one sending on, by its key. `started` is final: nothing here leads
 * out of it. False when the row was no longer in one of `from`.
 */
export async function settleHandover(
  requestKey: string,
  from: readonly Exclude<BlockingHandoverState, "started">[],
  to: Exclude<CloudHandoverState, "sending">,
): Promise<boolean> {
  const moved = await execute(
    `UPDATE cloud_handovers SET state = $3, request_text = NULL, updated_at = NOW()
      WHERE request_key = $1 AND state = ANY($2::text[])`,
    [requestKey, from, to],
  );
  return moved === 1;
}
