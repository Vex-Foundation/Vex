/**
 * Followed wallets and their activity (migration 188).
 *
 * Plain async functions over the engine DB client. The rules (which chain,
 * which address, which label) live in `@vex-agent/followed-wallets/service`;
 * this module only reads and writes rows, with two guarantees of its own:
 *
 *   - THE LIMIT UNDER ONE LOCK. Follow counts and inserts in one transaction
 *     behind `pg_advisory_xact_lock` on {@link FOLLOWED_WALLETS_LOCK_KEY}, so
 *     the chat tool and the Watchlist page cannot both pass the limit at once.
 *   - COMPARE-AND-SET CURSORS. {@link recordRead} moves a wallet's cursor only
 *     if it still holds the value the poller read, and inserts the activity row
 *     in the same transaction. A read that lost the race to another writer (an
 *     unfollow and re-follow, a second pass) records nothing and announces
 *     nothing.
 *
 * Nothing here moves funds: a row is an address to read and a notice to show.
 */

import type pg from "pg";

import { execute, query, queryOne, withTransaction } from "../client.js";

/** One advisory lock for the follow limit. */
export const FOLLOWED_WALLETS_LOCK_KEY = "vex.followed_wallets";

export type FollowedWalletOrigin = "chat" | "app";
export type FollowedWalletReadStatus = "pending" | "ok" | "unavailable";
export type WalletActivityDirection = "sent" | "received" | "self";

export interface FollowedWalletRow {
  readonly id: string;
  readonly chain: string;
  /** The EVM chain id; `null` on Solana. */
  readonly chainId: number | null;
  readonly address: string;
  readonly label: string | null;
  readonly cursor: string | null;
  readonly checkedAt: string | null;
  readonly readStatus: FollowedWalletReadStatus;
  readonly readReason: string | null;
  readonly origin: FollowedWalletOrigin;
  readonly sessionId: string | null;
  readonly createdAt: string;
}

/** One notice: new transactions found in one read, with its wallet's words. */
export interface WalletActivityRow {
  readonly id: string;
  readonly walletId: string;
  readonly chain: string;
  readonly chainId: number | null;
  readonly address: string;
  readonly label: string | null;
  readonly latest: string;
  readonly count: number;
  /** The cursor was not on the page: `count` is a lower bound ("50+"). */
  readonly capped: boolean;
  /** EVM only; `null` on Solana. */
  readonly direction: WalletActivityDirection | null;
  readonly detectedAt: string;
  readonly acknowledgedAt: string | null;
}

interface WalletDbRow extends pg.QueryResultRow {
  id: string;
  chain: string;
  chain_id: number | null;
  address: string;
  label: string | null;
  cursor: string | null;
  checked_at: Date | null;
  read_status: FollowedWalletReadStatus;
  read_reason: string | null;
  origin: FollowedWalletOrigin;
  session_id: string | null;
  created_at: Date;
}

interface ActivityDbRow extends pg.QueryResultRow {
  id: string;
  wallet_id: string;
  chain: string;
  chain_id: number | null;
  address: string;
  label: string | null;
  latest: string;
  count: number;
  capped: boolean;
  direction: WalletActivityDirection | null;
  detected_at: Date;
  acknowledged_at: Date | null;
}

const WALLET_COLUMNS = `id, chain, chain_id, address, label, cursor, checked_at, read_status,
  read_reason, origin, session_id, created_at`;

const ACTIVITY_SELECT = `SELECT a.id, a.wallet_id, a.chain, w.chain_id, w.address, w.label,
  a.latest, a.count, a.capped, a.direction, a.detected_at, a.acknowledged_at
  FROM followed_wallet_activity a JOIN followed_wallets w ON w.id = a.wallet_id`;

function iso(value: Date | null): string | null {
  return value === null ? null : value.toISOString();
}

function toWallet(row: WalletDbRow): FollowedWalletRow {
  return {
    id: row.id,
    chain: row.chain,
    chainId: row.chain_id,
    address: row.address,
    label: row.label,
    cursor: row.cursor,
    checkedAt: iso(row.checked_at),
    readStatus: row.read_status,
    readReason: row.read_reason,
    origin: row.origin,
    sessionId: row.session_id,
    createdAt: row.created_at.toISOString(),
  };
}

function toActivity(row: ActivityDbRow): WalletActivityRow {
  return {
    id: row.id,
    walletId: row.wallet_id,
    chain: row.chain,
    chainId: row.chain_id,
    address: row.address,
    label: row.label,
    latest: row.latest,
    count: row.count,
    capped: row.capped,
    direction: row.direction,
    detectedAt: row.detected_at.toISOString(),
    acknowledgedAt: iso(row.acknowledged_at),
  };
}

// ── Wallets ─────────────────────────────────────────────────────────

/** Every followed wallet, oldest follow first. */
export async function listWallets(): Promise<FollowedWalletRow[]> {
  const rows = await query<WalletDbRow>(`SELECT ${WALLET_COLUMNS} FROM followed_wallets ORDER BY created_at, id`);
  return rows.map(toWallet);
}

export async function getWallet(id: string): Promise<FollowedWalletRow | null> {
  const row = await queryOne<WalletDbRow>(`SELECT ${WALLET_COLUMNS} FROM followed_wallets WHERE id = $1`, [id]);
  return row === null ? null : toWallet(row);
}

export async function findWallet(chain: string, address: string): Promise<FollowedWalletRow | null> {
  const row = await queryOne<WalletDbRow>(
    `SELECT ${WALLET_COLUMNS} FROM followed_wallets WHERE chain = $1 AND address = $2`,
    [chain, address],
  );
  return row === null ? null : toWallet(row);
}

export interface NewFollowedWallet {
  readonly chain: string;
  readonly chainId: number | null;
  readonly address: string;
  readonly label: string | null;
  readonly origin: FollowedWalletOrigin;
  readonly sessionId: string | null;
}

export type FollowWalletResult =
  | { readonly ok: true; readonly wallet: FollowedWalletRow }
  | { readonly ok: false; readonly reason: "already_followed"; readonly wallet: FollowedWalletRow }
  | { readonly ok: false; readonly reason: "wallet_limit" };

/** Follow an address. Counts and inserts under the feature lock. */
export async function followWallet(input: NewFollowedWallet, limit: number): Promise<FollowWalletResult> {
  return withTransaction(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [FOLLOWED_WALLETS_LOCK_KEY]);
    const existing = await client.query<WalletDbRow>(
      `SELECT ${WALLET_COLUMNS} FROM followed_wallets WHERE chain = $1 AND address = $2`,
      [input.chain, input.address],
    );
    const found = existing.rows[0];
    if (found !== undefined) return { ok: false, reason: "already_followed", wallet: toWallet(found) };
    const counted = await client.query<{ n: string }>("SELECT COUNT(*)::text AS n FROM followed_wallets");
    if (Number(counted.rows[0]?.n ?? "0") >= limit) return { ok: false, reason: "wallet_limit" };
    // The session may have been deleted between the tool call and this write;
    // a dangling id is stored as NULL rather than failing the follow.
    const inserted = await client.query<WalletDbRow>(
      `INSERT INTO followed_wallets (chain, chain_id, address, label, origin, session_id)
       VALUES ($1, $2, $3, $4, $5, (SELECT id FROM sessions WHERE id = $6))
       RETURNING ${WALLET_COLUMNS}`,
      [input.chain, input.chainId, input.address, input.label, input.origin, input.sessionId],
    );
    const row = inserted.rows[0];
    if (row === undefined) throw new Error("followed wallet insert returned no row");
    return { ok: true, wallet: toWallet(row) };
  });
}

/** Stop following a wallet; its activity goes with it. `null` when there was none. */
export async function unfollowWallet(id: string): Promise<FollowedWalletRow | null> {
  const row = await queryOne<WalletDbRow>(`DELETE FROM followed_wallets WHERE id = $1 RETURNING ${WALLET_COLUMNS}`, [
    id,
  ]);
  return row === null ? null : toWallet(row);
}

/** The poller's read: never-read wallets first, then the least recently checked. */
export async function listDue(limit: number): Promise<FollowedWalletRow[]> {
  const rows = await query<WalletDbRow>(
    `SELECT ${WALLET_COLUMNS} FROM followed_wallets
      ORDER BY checked_at ASC NULLS FIRST, created_at, id LIMIT $1`,
    [limit],
  );
  return rows.map(toWallet);
}

// ── Reads ───────────────────────────────────────────────────────────

export interface NewWalletActivity {
  readonly latest: string;
  readonly count: number;
  readonly capped: boolean;
  readonly direction: WalletActivityDirection | null;
}

export type WalletReadRecord =
  /** A good read: the cursor moves to `cursor`, with a notice when there was news. */
  | { readonly kind: "ok"; readonly cursor: string | null; readonly activity: NewWalletActivity | null }
  /** A failed read: the cursor stays, the wallet is marked unavailable. */
  | { readonly kind: "unavailable"; readonly reason: string };

export type RecordReadResult =
  | { readonly recorded: true; readonly wallet: FollowedWalletRow; readonly activity: WalletActivityRow | null }
  | { readonly recorded: false };

/**
 * Write what one read found, only if the wallet still exists and its cursor
 * still holds `expectedCursor`. `recorded: false` means another writer moved
 * the cursor or the wallet was unfollowed, and the caller must not announce.
 * `activity` is `null` when there was no news or the same notice was already
 * stored (a replayed write).
 */
export async function recordRead(
  walletId: string,
  expectedCursor: string | null,
  record: WalletReadRecord,
  at: Date,
): Promise<RecordReadResult> {
  return withTransaction(async (client) => {
    const updated = record.kind === "ok"
      ? await client.query<WalletDbRow>(
          `UPDATE followed_wallets
              SET cursor = $3, checked_at = $4, read_status = 'ok', read_reason = NULL, updated_at = now()
            WHERE id = $1 AND cursor IS NOT DISTINCT FROM $2
            RETURNING ${WALLET_COLUMNS}`,
          [walletId, expectedCursor, record.cursor, at],
        )
      : await client.query<WalletDbRow>(
          `UPDATE followed_wallets
              SET checked_at = $3, read_status = 'unavailable', read_reason = $4, updated_at = now()
            WHERE id = $1 AND cursor IS NOT DISTINCT FROM $2
            RETURNING ${WALLET_COLUMNS}`,
          [walletId, expectedCursor, at, record.reason],
        );
    const row = updated.rows[0];
    if (row === undefined) return { recorded: false };
    const wallet = toWallet(row);
    if (record.kind !== "ok" || record.activity === null) return { recorded: true, wallet, activity: null };
    const a = record.activity;
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO followed_wallet_activity (wallet_id, chain, latest, count, capped, direction, detected_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (wallet_id, latest) DO NOTHING
       RETURNING id`,
      [walletId, wallet.chain, a.latest, a.count, a.capped, a.direction, at],
    );
    const id = inserted.rows[0]?.id;
    if (id === undefined) return { recorded: true, wallet, activity: null };
    const activity = await client.query<ActivityDbRow>(`${ACTIVITY_SELECT} WHERE a.id = $1`, [id]);
    const activityRow = activity.rows[0];
    if (activityRow === undefined) throw new Error("wallet activity insert returned no row");
    return { recorded: true, wallet, activity: toActivity(activityRow) };
  });
}

// ── Activity ────────────────────────────────────────────────────────

/** Notices the user has not closed yet, newest first. */
export async function listUnacknowledgedActivity(limit: number): Promise<WalletActivityRow[]> {
  const rows = await query<ActivityDbRow>(
    `${ACTIVITY_SELECT} WHERE a.acknowledged_at IS NULL ORDER BY a.detected_at DESC, a.id LIMIT $1`,
    [limit],
  );
  return rows.map(toActivity);
}

/** Each wallet's newest notice, for the Watchlist rows. */
export async function listLatestActivity(): Promise<WalletActivityRow[]> {
  const rows = await query<ActivityDbRow>(
    `SELECT DISTINCT ON (a.wallet_id) a.id, a.wallet_id, a.chain, w.chain_id, w.address, w.label,
       a.latest, a.count, a.capped, a.direction, a.detected_at, a.acknowledged_at
       FROM followed_wallet_activity a JOIN followed_wallets w ON w.id = a.wallet_id
      ORDER BY a.wallet_id, a.detected_at DESC, a.id`,
  );
  return rows.map(toActivity);
}

/** Mark notices seen. Returns how many changed. */
export async function acknowledgeActivity(ids: readonly string[]): Promise<number> {
  if (ids.length === 0) return 0;
  return execute(
    `UPDATE followed_wallet_activity SET acknowledged_at = now()
      WHERE id = ANY($1::uuid[]) AND acknowledged_at IS NULL`,
    [ids],
  );
}
