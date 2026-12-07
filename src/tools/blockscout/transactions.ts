/**
 * Parse one page of `GET /api/v2/addresses/{address}/transactions`
 * (BLOCKSCOUT.md §6): `{ items: [...], next_page_params: object | null }`,
 * up to 50 transactions, newest first.
 *
 * Only what a followed-wallet notice needs is read: the hash, the sender, the
 * recipient (absent on a contract creation), whether it failed, and when. The
 * rest of each item (decoded input, token transfers, fees) is ignored, so a
 * provider adding fields never breaks the read. A page with any item that does
 * not fit is refused whole: counting back to a cursor over a page with holes
 * would miscount.
 */

import { z } from "zod";

export const BLOCKSCOUT_TRANSACTIONS_PAGE_SIZE = 50;

export type AddressTransactionDirection = "sent" | "received" | "self";

export interface BlockscoutAddressTransaction {
  /** 0x-prefixed 32-byte hash, lowercase. */
  readonly hash: string;
  /** Lowercase. */
  readonly from: string;
  /** Lowercase; `null` on a contract creation. */
  readonly to: string | null;
  /** The transaction reverted. A pending one is not failed. */
  readonly failed: boolean;
  /** ISO time, or `null` while pending. */
  readonly timestamp: string | null;
}

export type BlockscoutTransactionsParse =
  | {
      readonly status: "ok";
      readonly items: readonly BlockscoutAddressTransaction[];
      /** Another page exists past this one. */
      readonly hasMore: boolean;
    }
  | { readonly status: "invalid_document" };

const TX_HASH = /^0x[0-9a-fA-F]{64}$/;

const addressRef = z.object({ hash: z.string().min(1).max(128) });

const itemSchema = z.object({
  hash: z.string().regex(TX_HASH),
  from: addressRef,
  to: addressRef.nullable(),
  status: z.string().nullable().optional(),
  timestamp: z.string().nullable().optional(),
});

const pageSchema = z.object({
  items: z.array(z.unknown()).max(BLOCKSCOUT_TRANSACTIONS_PAGE_SIZE),
  next_page_params: z.unknown().optional(),
});

export function parseBlockscoutAddressTransactions(document: unknown): BlockscoutTransactionsParse {
  const page = pageSchema.safeParse(document);
  if (!page.success) return { status: "invalid_document" };
  const items: BlockscoutAddressTransaction[] = [];
  for (const raw of page.data.items) {
    const item = itemSchema.safeParse(raw);
    if (!item.success) return { status: "invalid_document" };
    items.push({
      hash: item.data.hash.toLowerCase(),
      from: item.data.from.hash.toLowerCase(),
      to: item.data.to === null ? null : item.data.to.hash.toLowerCase(),
      failed: item.data.status === "error",
      timestamp: item.data.timestamp ?? null,
    });
  }
  const next = page.data.next_page_params;
  return { status: "ok", items, hasMore: next !== null && next !== undefined };
}

/**
 * Which way a transaction went for the followed address. A contract creation
 * and anything the address sent count as sent; to itself is self; anything
 * else that lists it (it was the recipient) counts as received.
 */
export function transactionDirection(
  tx: Pick<BlockscoutAddressTransaction, "from" | "to">,
  followed: string,
): AddressTransactionDirection {
  const self = followed.toLowerCase();
  if (tx.from === self) return tx.to === self ? "self" : "sent";
  return "received";
}
