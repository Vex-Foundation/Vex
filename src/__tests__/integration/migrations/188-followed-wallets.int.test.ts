/**
 * Integration: migration 188 (followed wallets and their activity) against
 * real Postgres. The suite's database is already migrated by globalSetup; this
 * file re-applies 188 to prove it is idempotent, then proves every CHECK, the
 * two unique keys and the cascade refuse or remove what they must.
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { closePool, execute, query, queryOne } from "@vex-agent/db/client.js";
import { getVexAgentMigrationsDir } from "@utils/package-assets.js";

const MIGRATION_188 = path.join(getVexAgentMigrationsDir(), "188_followed_wallets.sql");
const EVM_ADDRESS = "0xd8da6bf26964af9d7eed9e03e53415d37aa96045";
const SOL_ADDRESS = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";

async function insertWallet(over: Record<string, unknown> = {}): Promise<string> {
  const row = {
    chain: "base",
    chain_id: 8453,
    address: EVM_ADDRESS,
    origin: "app",
    ...over,
  };
  const columns = Object.keys(row);
  const inserted = await queryOne<{ id: string }>(
    `INSERT INTO followed_wallets (${columns.join(", ")})
     VALUES (${columns.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING id`,
    Object.values(row),
  );
  if (inserted === null) throw new Error("no row");
  return inserted.id;
}

async function insertActivity(walletId: string, over: Record<string, unknown> = {}): Promise<void> {
  const row = {
    wallet_id: walletId,
    chain: "base",
    latest: "0xaaa",
    count: 1,
    direction: "sent",
    ...over,
  };
  const columns = Object.keys(row);
  await execute(
    `INSERT INTO followed_wallet_activity (${columns.join(", ")})
     VALUES (${columns.map((_, i) => `$${i + 1}`).join(", ")})`,
    Object.values(row),
  );
}

beforeEach(async () => {
  await execute("DELETE FROM followed_wallets");
});

afterAll(async () => {
  await execute("DELETE FROM followed_wallets");
  await closePool();
});

describe("migration 188: followed_wallets and followed_wallet_activity", () => {
  it("re-applies without error (idempotent DDL)", async () => {
    await execute(readFileSync(MIGRATION_188, "utf8"));
    await execute(readFileSync(MIGRATION_188, "utf8"));
    const tables = await query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables
        WHERE table_name IN ('followed_wallets', 'followed_wallet_activity') ORDER BY table_name`,
    );
    expect(tables.map((t) => t.table_name)).toEqual(["followed_wallet_activity", "followed_wallets"]);
  });

  it("starts a wallet pending, with no cursor and no check time", async () => {
    const id = await insertWallet();
    const row = await queryOne<{ read_status: string; cursor: string | null; checked_at: Date | null; label: string | null }>(
      "SELECT read_status, cursor, checked_at, label FROM followed_wallets WHERE id = $1",
      [id],
    );
    expect(row).toEqual({ read_status: "pending", cursor: null, checked_at: null, label: null });
  });

  it("keeps one row per chain and address", async () => {
    await insertWallet();
    await expect(insertWallet()).rejects.toThrow(/followed_wallets_chain_address_key/);
    // The same address on another chain is another wallet.
    await insertWallet({ chain: "ethereum", chain_id: 1 });
  });

  it("refuses a label longer than 40 characters or blank", async () => {
    await insertWallet({ label: "L".repeat(40) });
    await expect(insertWallet({ chain: "ethereum", chain_id: 1, label: "L".repeat(41) })).rejects.toThrow(
      /check constraint/,
    );
    await expect(insertWallet({ chain: "ethereum", chain_id: 1, label: "" })).rejects.toThrow(/check constraint/);
  });

  it("refuses an unknown read status or origin", async () => {
    await expect(insertWallet({ read_status: "stale" })).rejects.toThrow(/check constraint/);
    await expect(insertWallet({ origin: "studio" })).rejects.toThrow(/check constraint/);
  });

  it("ties a reason to an unavailable read, and only to it", async () => {
    await expect(insertWallet({ read_status: "unavailable" })).rejects.toThrow(/followed_wallets_read_reason_chk/);
    await expect(insertWallet({ read_status: "ok", read_reason: "timeout" })).rejects.toThrow(
      /followed_wallets_read_reason_chk/,
    );
    await insertWallet({ read_status: "unavailable", read_reason: "timeout" });
  });

  it("gives every EVM chain an id and Solana none", async () => {
    await expect(insertWallet({ chain_id: null })).rejects.toThrow(/followed_wallets_chain_id_chk/);
    await expect(insertWallet({ chain: "solana", chain_id: 1, address: SOL_ADDRESS })).rejects.toThrow(
      /followed_wallets_chain_id_chk/,
    );
    await insertWallet({ chain: "solana", chain_id: null, address: SOL_ADDRESS });
  });

  it("keeps one activity row per wallet and newest transaction", async () => {
    const id = await insertWallet();
    await insertActivity(id);
    await expect(insertActivity(id)).rejects.toThrow(/followed_wallet_activity_wallet_latest_key/);
    await insertActivity(id, { latest: "0xbbb" });
  });

  it("refuses a count outside 1 to 50 and an unknown direction", async () => {
    const id = await insertWallet();
    await expect(insertActivity(id, { count: 0 })).rejects.toThrow(/check constraint/);
    await expect(insertActivity(id, { count: 51 })).rejects.toThrow(/check constraint/);
    await expect(insertActivity(id, { direction: "sideways" })).rejects.toThrow(/check constraint/);
    await insertActivity(id, { count: 50, capped: true });
  });

  it("needs a direction on EVM and refuses one on Solana", async () => {
    const evm = await insertWallet();
    const sol = await insertWallet({ chain: "solana", chain_id: null, address: SOL_ADDRESS });
    await expect(insertActivity(evm, { direction: null })).rejects.toThrow(/followed_wallet_activity_direction_chk/);
    await expect(insertActivity(sol, { chain: "solana", direction: "sent" })).rejects.toThrow(
      /followed_wallet_activity_direction_chk/,
    );
    await insertActivity(sol, { chain: "solana", direction: null });
  });

  it("refuses an activity row whose chain is not its wallet's", async () => {
    const evm = await insertWallet();
    await expect(insertActivity(evm, { chain: "solana", direction: null })).rejects.toThrow(
      /followed_wallet_activity_wallet_fkey/,
    );
  });

  it("removes a wallet's activity when the wallet is unfollowed", async () => {
    const id = await insertWallet();
    await insertActivity(id);
    await insertActivity(id, { latest: "0xbbb" });
    await execute("DELETE FROM followed_wallets WHERE id = $1", [id]);
    const left = await queryOne<{ n: string }>("SELECT COUNT(*)::text AS n FROM followed_wallet_activity");
    expect(left?.n).toBe("0");
  });

  it("keeps the wallet when its chat session is deleted", async () => {
    await execute("INSERT INTO sessions (id) VALUES ('fw-188-session') ON CONFLICT DO NOTHING");
    const id = await insertWallet({ origin: "chat", session_id: "fw-188-session" });
    await execute("DELETE FROM sessions WHERE id = 'fw-188-session'");
    const row = await queryOne<{ session_id: string | null }>("SELECT session_id FROM followed_wallets WHERE id = $1", [
      id,
    ]);
    expect(row?.session_id).toBeNull();
  });
});
