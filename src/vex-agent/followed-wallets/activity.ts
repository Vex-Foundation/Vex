/**
 * The counting rule for followed-wallet activity: given what one read
 * returned and the cursor (the newest transaction already seen), what moves
 * and what, if anything, is news. Pure: no I/O, no clock.
 *
 * - FIRST READ (no cursor): store the newest transaction as the cursor and
 *   report nothing, so old history is never news. A wallet whose last good
 *   read found no transactions at all (`seenEmpty`) is not a first read: its
 *   first transactions are news.
 * - UNCHANGED (the newest is the cursor, or the page has nothing new): only
 *   the check time moves.
 * - OTHERWISE: count back to the cursor. When the cursor is not on the page
 *   and the page is full, the count is a lower bound and reported as "50+".
 *
 * A page is either BOUNDED (the reader already stopped at the cursor, as
 * Solana's `until` does, so every item is new) or UNBOUNDED (the newest page
 * whatever the cursor, as Blockscout returns, so the cursor is searched for).
 * Pending transactions are skipped: one can vanish, and a vanished cursor
 * would turn the next read into a false "50+".
 */

import type { WalletActivityDirection } from "../db/repos/followed-wallets.js";

export const ACTIVITY_PAGE_LIMIT = 50;

export interface ActivityItem {
  /** The transaction hash (EVM) or signature (Solana). */
  readonly id: string;
  readonly pending: boolean;
  /** EVM only; `null` on Solana. */
  readonly direction: WalletActivityDirection | null;
}

export interface ActivityPage {
  /** Newest first. */
  readonly items: readonly ActivityItem[];
  /** Another page exists past this one. */
  readonly hasMore: boolean;
  /** The reader stopped at the cursor, so every item is newer than it. */
  readonly boundedByCursor: boolean;
}

export type ActivityOutcome =
  /** The first read: store `cursor`, report nothing. */
  | { readonly kind: "first_read"; readonly cursor: string | null }
  /** Nothing new: keep the cursor, update the check time. */
  | { readonly kind: "unchanged" }
  /** News: move the cursor to `latest` and report it. */
  | {
      readonly kind: "activity";
      readonly latest: string;
      readonly count: number;
      /** The count is a lower bound ("50+"). */
      readonly capped: boolean;
      readonly direction: WalletActivityDirection | null;
    };

export function countNewActivity(
  cursor: string | null,
  page: ActivityPage,
  seenEmpty = false,
): ActivityOutcome {
  const settled = page.items.filter((item) => !item.pending);
  const newest = settled[0];
  if (cursor === null && !seenEmpty) return { kind: "first_read", cursor: newest?.id ?? null };
  if (newest === undefined || newest.id === cursor) return { kind: "unchanged" };
  if (cursor === null) {
    // The wallet had no transactions at its last good read: all of these are new.
    const capped = page.hasMore;
    return {
      kind: "activity",
      latest: newest.id,
      count: capped ? ACTIVITY_PAGE_LIMIT : Math.min(settled.length, ACTIVITY_PAGE_LIMIT),
      capped,
      direction: newest.direction,
    };
  }

  let count: number;
  let capped: boolean;
  if (page.boundedByCursor) {
    count = settled.length;
    capped = page.hasMore;
  } else {
    const at = settled.findIndex((item) => item.id === cursor);
    if (at >= 0) {
      count = at;
      capped = false;
    } else {
      // The cursor is older than this page: everything here is new, and more
      // may lie past it.
      count = settled.length;
      capped = page.hasMore;
    }
  }
  count = Math.min(Math.max(count, 1), ACTIVITY_PAGE_LIMIT);
  if (capped) count = ACTIVITY_PAGE_LIMIT;
  return { kind: "activity", latest: newest.id, count, capped, direction: newest.direction };
}

/** "3", or "50+" when the count is a lower bound. */
export function activityCountText(count: number, capped: boolean): string {
  return capped ? `${ACTIVITY_PAGE_LIMIT}+` : String(count);
}
