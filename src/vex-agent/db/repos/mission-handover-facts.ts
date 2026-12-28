/**
 * What is known here of a mission that may be continued elsewhere: its last
 * run, what its runs really used, and what of it is still open.
 *
 * Read only. Everything counts from the mission's first run: a restarted
 * mission leaves the orders of its earlier runs behind too. A read that fails
 * rejects, so a caller never takes "could not read" for "nothing there".
 */

import type { PoolClient } from "pg";
import { withTransaction } from "../client.js";
import { getMission, type Mission } from "./missions.js";

export interface HandoverRun {
  readonly id: string;
  readonly status: string;
  readonly startedAt: Date | null;
  readonly endedAt: Date | null;
  readonly baselineJson: unknown;
  readonly contractSnapshotJson: unknown;
}

/** One way the mission acted, once per tool and place. */
export interface UsedTool {
  readonly toolId: string;
  readonly chainId: string | null;
  /** The chain and the Lighter environment as the call named them. */
  readonly chain: string | null;
  readonly environment: string | null;
}

export interface UsedLighter {
  readonly environment: "core" | "rhc";
  readonly spot: boolean;
}

export interface OpenLighterOrder {
  readonly environment: "core" | "rhc";
  readonly symbol: string | null;
  readonly side: string;
  readonly amount: string | null;
  readonly price: string | null;
  readonly trigger: string | null;
}

export interface OpenLighterPair {
  readonly environment: "core" | "rhc";
  readonly symbol: string | null;
}

export interface OpenLighterPosition {
  readonly environment: "core" | "rhc";
  readonly symbol: string | null;
  readonly size: string | null;
}

export interface OtherOpenPosition {
  readonly namespace: string;
  readonly type: string;
  readonly chain: string;
}

/** Confirmed on-chain actions that may leave a position or a token behind. */
export interface DoneActions {
  readonly kind: string;
  readonly protocol: string;
  readonly count: number;
}

export interface RecentAction {
  readonly kind: string;
  readonly protocol: string;
  readonly at: Date;
  readonly amountIn: string | null;
  readonly symbolIn: string | null;
  readonly amountOut: string | null;
  readonly symbolOut: string | null;
}

export interface MissionHandoverFacts {
  readonly mission: Mission;
  readonly run: HandoverRun;
  readonly used: readonly UsedTool[];
  readonly usedLighter: readonly UsedLighter[];
  readonly orders: readonly OpenLighterOrder[];
  readonly pairs: readonly OpenLighterPair[];
  readonly positions: readonly OpenLighterPosition[];
  /** Orders were filled on an account whose positions were never read. */
  readonly positionsUnread: boolean;
  readonly otherPositions: readonly OtherOpenPosition[];
  readonly done: readonly DoneActions[];
  readonly recent: readonly RecentAction[];
  readonly bought: readonly string[];
  readonly failed: number;
}

/** Lighter's spot markets have ids from here on; see `tools/lighter/order-preview.ts`. */
const SPOT_FROM = 2_048;
const RECENT = 10;

/** The session's latest run and its mission, or null when nothing ever ran there. */
async function latestRun(client: PoolClient, sessionId: string): Promise<(HandoverRun & { readonly missionId: string }) | null> {
  const { rows } = await client.query<HandoverRun & { missionId: string }>(
    `SELECT r.id, r.mission_id AS "missionId", r.status, r.started_at AS "startedAt", r.ended_at AS "endedAt",
            r.baseline_json AS "baselineJson", r.contract_snapshot_json AS "contractSnapshotJson"
       FROM mission_runs r
       JOIN sessions s ON s.id = r.session_id
      WHERE r.session_id = $1 AND s.deleted_at IS NULL
      ORDER BY r.started_at DESC NULLS LAST, r.id DESC LIMIT 1`,
    [sessionId],
  );
  return rows[0] ?? null;
}

export async function readMissionHandoverFacts(sessionId: string): Promise<MissionHandoverFacts | null> {
  const read = await withTransaction(async (client) => {
    await client.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY");
    const run = await latestRun(client, sessionId);
    if (run === null) return null;

    const all = async <T extends object>(sql: string, params: unknown[]): Promise<T[]> =>
      (await client.query<T>(sql, params)).rows;
    const [first] = await all<{ began: Date | null }>(
      `SELECT min(started_at) AS began FROM mission_runs WHERE mission_id = $1`,
      [run.missionId],
    );
    const since = [sessionId, first?.began ?? new Date(0)];

    const used = await all<UsedTool>(
      `SELECT DISTINCT e.tool_id AS "toolId", a.chain_id::text AS "chainId",
              left(lower(e.params->>'chain'), 64) AS chain, left(lower(e.params->>'environment'), 16) AS environment
         FROM protocol_executions e
         LEFT JOIN agent_activity a ON a.protocol_execution_id = e.id
        WHERE e.session_id = $1 AND e.created_at >= $2`,
      since,
    );
    const usedLighter = await all<UsedLighter>(
      `SELECT DISTINCT environment, market_index >= ${SPOT_FROM} AS spot FROM lighter_order_execution_intents
        WHERE session_id = $1 AND created_at >= $2 AND approval_status = 'approved'`,
      since,
    );
    // Every order of this chat that rests on the book, however old.
    const orders = await all<OpenLighterOrder>(
      `SELECT o.environment, o.side, p.preview_json->>'symbol' AS symbol,
              p.preview_json#>>'{baseAmount,display}' AS amount, p.preview_json#>>'{price,display}' AS price,
              p.preview_json#>>'{triggerPrice,display}' AS trigger
         FROM lighter_order_execution_intents o
         JOIN lighter_order_previews p ON p.preview_id = o.preview_id
        WHERE o.session_id = $1 AND o.execution_state IN ('open', 'partially_filled')
          AND NOT (o.execution_state = 'partially_filled' AND o.provider_outcome_source = 'inactive_order')
        ORDER BY o.created_at DESC`,
      [sessionId],
    );
    const pairs = await all<OpenLighterPair>(
      `SELECT o.environment, p.preview_json->>'symbol' AS symbol
         FROM lighter_oco_execution_intents o
         JOIN lighter_order_previews p ON p.preview_id = o.stop_loss_preview_id
        WHERE o.session_id = $1 AND o.execution_state = 'active'
        ORDER BY o.created_at DESC`,
      [sessionId],
    );
    const accounts = `SELECT DISTINCT environment, account_index FROM lighter_order_execution_intents
                       WHERE session_id = $1 AND approval_status = 'approved'`;
    const positions = await all<OpenLighterPosition>(
      `SELECT m.environment, m.position->>'marketSymbol' AS symbol, m.position->>'size' AS size
         FROM lighter_position_market_state m JOIN (${accounts}) a USING (environment, account_index)
        WHERE m.open ORDER BY m.environment, m.market_index`,
      [sessionId],
    );
    const [unread] = await all<{ unread: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM (${accounts}) a
          WHERE NOT EXISTS (SELECT 1 FROM lighter_position_observations v
                             WHERE v.environment = a.environment AND v.account_index = a.account_index)
       ) AS unread`,
      [sessionId],
    );
    const otherPositions = await all<OtherOpenPosition>(
      `SELECT namespace, position_type AS type, chain FROM proj_open_positions
        WHERE status = 'open' AND COALESCE(opened_at, synced_at) >= $2
          AND lower(wallet_address) IN (SELECT lower(wallet_address) FROM agent_activity WHERE session_id = $1)
        ORDER BY id DESC`,
      since,
    );
    const main = `session_id = $1 AND created_at >= $2 AND event_role NOT IN ('allowance', 'allowance_reset', 'bridge_fee')`;
    const done = await all<DoneActions>(
      `SELECT kind, protocol, count(*)::int AS count FROM agent_activity
        WHERE ${main} AND status = 'confirmed' GROUP BY kind, protocol ORDER BY count(*) DESC, kind, protocol`,
      since,
    );
    const recent = await all<RecentAction>(
      `SELECT kind, protocol, COALESCE(confirmed_at, created_at) AS at,
              COALESCE(executed_amount_in_human, amount_in_human) AS "amountIn", token_in_symbol AS "symbolIn",
              COALESCE(executed_amount_out_human, amount_out_human) AS "amountOut", token_out_symbol AS "symbolOut"
         FROM agent_activity WHERE ${main} AND status = 'confirmed'
        ORDER BY created_at DESC, id DESC LIMIT ${RECENT}`,
      since,
    );
    const bought = await all<{ symbol: string }>(
      `SELECT DISTINCT token_out_symbol AS symbol FROM agent_activity
        WHERE ${main} AND status = 'confirmed' AND kind = 'swap' AND token_out_symbol IS NOT NULL ORDER BY 1`,
      since,
    );
    const [failed] = await all<{ n: number }>(
      `SELECT count(*)::int AS n FROM agent_activity WHERE ${main} AND status = 'definitively_failed'`,
      since,
    );
    return {
      run,
      used,
      usedLighter,
      orders,
      pairs,
      positions,
      positionsUnread: unread?.unread === true,
      otherPositions,
      done,
      recent,
      bought: bought.map((row) => row.symbol),
      failed: failed?.n ?? 0,
    };
  });
  const mission = read === null ? null : await getMission(read.run.missionId);
  return read === null || mission === null ? null : { ...read, mission };
}
