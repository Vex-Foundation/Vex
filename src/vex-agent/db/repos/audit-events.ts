/**
 * The audit log (migration 191): one append-only row per change to the
 * user's own setup, read by Settings > Records > Audit log.
 *
 * {@link recordAuditEvent} is the one way in, and it is a RECORD, never a
 * gate: it never throws, never retries and never changes what the caller
 * does. Two ways to call it:
 *
 *   - INSIDE the caller's transaction (`{ tx: client }`), when the change
 *     itself runs in one. The row commits or rolls back with the change. The
 *     insert runs under a SAVEPOINT, so a failed audit write is rolled back
 *     alone and the caller's transaction carries on as if it had not been
 *     tried.
 *   - AFTER the change commits (no `tx`), on the pool. A failure is logged
 *     and dropped.
 *
 * What a row may say is closed (`audit-events/catalogue.ts`), and its
 * details are filtered (`audit-events/details.ts`): no secret is ever
 * written. See `audit-events/README.md`.
 *
 * NOT FOR THE MODEL. Nothing here is a tool, and no Studio, MCP or prompt
 * code reads this table.
 */

import type pg from "pg";
import logger from "@utils/logger.js";
import { getPool, queryWith } from "../client.js";
import { jsonb } from "../params.js";
import {
  AUDIT_GROUPS,
  type AuditActor,
  type AuditEvent,
  type AuditGroup,
  type AuditService,
} from "./audit-events/catalogue.js";
import { keptDetails, looksLikeSecret } from "./audit-events/details.js";

export * from "./audit-events/catalogue.js";
export { looksLikeSecret } from "./audit-events/details.js";

/** The page's size; the reader never returns more. */
export const AUDIT_PAGE_SIZE = 30;

const SAVEPOINT = "vex_audit_event";

/**
 * The caller's open transaction: any pg client (a pool client or main's own
 * `Client`) with a `BEGIN` already issued.
 */
export interface AuditTransaction {
  query(sql: string, params?: unknown[]): Promise<unknown>;
}

interface AuditRowValues {
  readonly entityType: string;
  readonly entityId: string;
  readonly action: string;
  readonly fromState: string | null;
  readonly toState: string | null;
  readonly actorType: "user" | "agent" | "service";
  readonly actorService: AuditService | null;
  readonly idempotencyKey: string | null;
  readonly details: Readonly<Record<string, string>>;
}

/**
 * The row an event becomes, or a reason it cannot be written. An id or a
 * state that looks like a secret refuses the whole row: it would be shown.
 */
export function auditRowOf(event: AuditEvent): AuditRowValues | { readonly refused: string } {
  if ((event.from === undefined) !== (event.to === undefined)) return { refused: "half_a_move" };
  for (const value of [event.entityId, event.from, event.to, event.idempotencyKey]) {
    if (value !== undefined && looksLikeSecret(value)) return { refused: "secret_shaped_field" };
  }
  const { kept, dropped } = keptDetails(event.details);
  if (dropped.length > 0) {
    // Names only: a dropped value is never logged.
    logger.warn("audit.details_dropped", { entityType: event.entityType, action: event.action, keys: dropped });
  }
  const actor: AuditActor = event.actor;
  return {
    entityType: event.entityType,
    entityId: event.entityId,
    action: event.action,
    fromState: event.from ?? null,
    toState: event.to ?? null,
    actorType: typeof actor === "string" ? actor : "service",
    actorService: typeof actor === "string" ? null : actor.service,
    idempotencyKey: event.idempotencyKey ?? null,
    details: kept,
  };
}

const INSERT_SQL = `INSERT INTO audit_events
  (entity_type, entity_id, action, from_state, to_state, actor_type, actor_service, idempotency_key, details)
  VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
  ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING`;

async function insertRow(exec: AuditTransaction, row: AuditRowValues): Promise<void> {
  await exec.query(INSERT_SQL, [
    row.entityType,
    row.entityId,
    row.action,
    row.fromState,
    row.toState,
    row.actorType,
    row.actorService,
    row.idempotencyKey,
    jsonb(row.details),
  ]);
}

function logFailure(event: AuditEvent, cause: unknown): void {
  logger.warn("audit.write_failed", {
    entityType: event.entityType,
    action: event.action,
    error: cause instanceof Error ? cause.message : String(cause),
  });
}

/**
 * Record one audit event. Never throws: resolves `true` when the row was
 * written (or a replay of an idempotent one), `false` when it was not, which
 * the caller ignores.
 *
 * With `tx`, the caller's open transaction: the row commits with the change,
 * and a failed insert is undone alone (SAVEPOINT), never the change. Without
 * it, call this only after the change has committed.
 */
export async function recordAuditEvent(
  event: AuditEvent,
  options: { readonly tx?: AuditTransaction } = {},
): Promise<boolean> {
  let row: AuditRowValues | { readonly refused: string };
  try {
    row = auditRowOf(event);
  } catch (cause) {
    logFailure(event, cause);
    return false;
  }
  if ("refused" in row) {
    logger.warn("audit.write_refused", { entityType: event.entityType, action: event.action, reason: row.refused });
    return false;
  }
  const { tx } = options;
  if (tx === undefined) {
    try {
      await insertRow(getPool(), row);
      return true;
    } catch (cause) {
      logFailure(event, cause);
      return false;
    }
  }
  try {
    await tx.query(`SAVEPOINT ${SAVEPOINT}`);
  } catch (cause) {
    // Not in a transaction, or the transaction already failed: the caller's
    // own outcome decides what happens next, not this.
    logFailure(event, cause);
    return false;
  }
  try {
    await insertRow(tx, row);
    await tx.query(`RELEASE SAVEPOINT ${SAVEPOINT}`);
    return true;
  } catch (cause) {
    logFailure(event, cause);
    await tx
      .query(`ROLLBACK TO SAVEPOINT ${SAVEPOINT}`)
      .then(() => tx.query(`RELEASE SAVEPOINT ${SAVEPOINT}`))
      .catch((rollbackCause: unknown) => logFailure(event, rollbackCause));
    return false;
  }
}

// ── The reader ───────────────────────────────────────────────────────

/** One row as the page reads it. */
export interface AuditLogItem {
  readonly id: string;
  readonly seq: number;
  readonly entityType: string;
  readonly entityId: string;
  readonly action: string;
  readonly fromState: string | null;
  readonly toState: string | null;
  readonly actorType: "user" | "agent" | "service";
  readonly actorService: string | null;
  readonly details: Readonly<Record<string, string>>;
  readonly at: string;
}

export interface AuditLogPage {
  readonly items: ReadonlyArray<AuditLogItem>;
  /** The `before` for the next (older) page; null when this was the last. */
  readonly next: number | null;
}

interface AuditDbRow extends pg.QueryResultRow {
  id: string;
  seq: string;
  entity_type: string;
  entity_id: string;
  action: string;
  from_state: string | null;
  to_state: string | null;
  actor_type: "user" | "agent" | "service";
  actor_service: string | null;
  details: unknown;
  created_at: Date;
}

/** The stored details again, as strings only (a reader never trusts a shape). */
function detailsOf(raw: unknown): Readonly<Record<string, string>> {
  if (typeof raw !== "object" || raw === null) return {};
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === "string") out[key] = value;
  }
  return keptDetails(out).kept;
}

/**
 * The audit log, newest first, a page at a time: `before` is the last row's
 * `seq` from the previous page, `group` one of the Show filter's groups.
 */
export async function listAuditEvents(input: {
  readonly group: AuditGroup | null;
  readonly before: number | null;
  readonly limit?: number;
}): Promise<AuditLogPage> {
  const page = Math.min(Math.max(Math.trunc(input.limit ?? AUDIT_PAGE_SIZE), 1), AUDIT_PAGE_SIZE);
  const where: string[] = [];
  const params: unknown[] = [];
  if (input.group !== null) {
    params.push([...AUDIT_GROUPS[input.group]]);
    where.push(`entity_type = ANY($${String(params.length)}::text[])`);
  }
  if (input.before !== null) {
    params.push(input.before);
    where.push(`seq < $${String(params.length)}`);
  }
  params.push(page + 1);
  const rows = await queryWith<AuditDbRow>(
    getPool(),
    `SELECT id, seq, entity_type, entity_id, action, from_state, to_state,
            actor_type, actor_service, details, created_at
       FROM audit_events
      ${where.length > 0 ? `WHERE ${where.join(" AND ")}` : ""}
      ORDER BY seq DESC
      LIMIT $${String(params.length)}`,
    params,
  );
  const items = rows.slice(0, page).map(
    (r): AuditLogItem => ({
      id: r.id,
      seq: Number(r.seq),
      entityType: r.entity_type,
      entityId: r.entity_id,
      action: r.action,
      fromState: r.from_state,
      toState: r.to_state,
      actorType: r.actor_type,
      actorService: r.actor_service,
      details: detailsOf(r.details),
      at: r.created_at.toISOString(),
    }),
  );
  const last = items.at(-1);
  return { items, next: rows.length > page && last !== undefined ? last.seq : null };
}
