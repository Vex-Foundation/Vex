/**
 * Integration: migration 185 applies ON TOP OF a schema that stands at 184
 * with followed tokens and alerts already stored, keeps those rows intact, is
 * idempotent, accepts a well-formed Lighter market row and refuses a bad kind,
 * a bad environment, a key that does not match, and a missing quote asset.
 *
 * Mechanism (the 182 template): a second, disposable database inside the
 * suite's testcontainer, the real `runMigrationsWithProgress` pointed at a
 * staging directory holding only the files at or below 184, then 185 copied
 * in and the runner invoked again. Nothing is stubbed.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { copyFileSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import pg from "pg";

import { runMigrationsWithProgress } from "../../../lib/db/migrate-runner.js";
import { getVexAgentMigrationsDir } from "@utils/package-assets.js";

const SOURCE_DIR = getVexAgentMigrationsDir();
const TARGET_DB = "vex_185_probe";
const MIGRATION_185 = "185_watchlist_lighter_markets.sql";
const TOKEN_KEY = "base:0x4200000000000000000000000000000000000006";

let pool: pg.Pool;
let stagingDir: string;

function filesUpTo(maxVersion: number): string[] {
  return readdirSync(SOURCE_DIR)
    .filter((f) => f.endsWith(".sql") && /^\d{3}_/.test(f))
    .filter((f) => Number.parseInt(f.slice(0, 3), 10) <= maxVersion)
    .sort();
}

async function schemaVersion(): Promise<number> {
  const res = await pool.query<{ v: string }>("SELECT COALESCE(MAX(version), 0)::text AS v FROM schema_version");
  return Number(res.rows[0]?.v ?? "0");
}

async function insertItem(row: Record<string, unknown>): Promise<void> {
  const columns = Object.keys(row);
  await pool.query(
    `INSERT INTO watchlist_items (${columns.join(", ")}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(", ")})`,
    Object.values(row),
  );
}

async function insertAlert(over: Record<string, unknown> = {}): Promise<void> {
  const row = {
    asset_kind: "lighter_perp",
    chain: "rhc",
    address: "1",
    asset_key: "lighter:rhc:1",
    label: "BTC",
    quote_asset: "USDG",
    condition: "above",
    value: "100000",
    reference_price: "90000",
    trigger_price: "100000",
    direction: "above",
    origin: "app",
    ...over,
  };
  const columns = Object.keys(row);
  await pool.query(
    `INSERT INTO price_alerts (${columns.join(", ")}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(", ")})`,
    Object.values(row),
  );
}

const LIGHTER_ITEM = {
  asset_kind: "lighter_perp",
  chain: "core",
  address: "4",
  asset_key: "lighter:core:4",
  label: "1000PEPE",
  quote_asset: "USDC",
};

beforeAll(async () => {
  const base = process.env.VEX_DB_URL;
  if (!base) throw new Error("VEX_DB_URL is unset - globalSetup did not run.");
  const admin = new pg.Pool({ connectionString: base });
  try {
    await admin.query(`DROP DATABASE IF EXISTS ${TARGET_DB}`);
    await admin.query(`CREATE DATABASE ${TARGET_DB}`);
  } finally {
    await admin.end();
  }
  const url = new URL(base);
  url.pathname = `/${TARGET_DB}`;
  pool = new pg.Pool({ connectionString: url.toString() });
  stagingDir = mkdtempSync(path.join(tmpdir(), "vex-185-"));
}, 120_000);

afterAll(async () => {
  await pool?.end();
  if (stagingDir) rmSync(stagingDir, { recursive: true, force: true });
  const base = process.env.VEX_DB_URL;
  if (base) {
    const admin = new pg.Pool({ connectionString: base });
    try {
      await admin.query(`DROP DATABASE IF EXISTS ${TARGET_DB}`);
    } finally {
      await admin.end();
    }
  }
});

describe("migration 185 on a schema that stands at 184", () => {
  it("reaches 184, where a Lighter row is refused, and seeds token rows", async () => {
    const upTo184 = filesUpTo(184);
    for (const f of upTo184) copyFileSync(path.join(SOURCE_DIR, f), path.join(stagingDir, f));
    const result = await runMigrationsWithProgress({ pool, migrationsDir: stagingDir });
    expect(result.applied).toBe(upTo184.length);
    expect(await schemaVersion()).toBe(184);

    await expect(
      pool.query(
        "INSERT INTO watchlist_items (asset_kind, chain, address, asset_key, label) VALUES ('lighter_perp', 'core', '4', 'lighter:core:4', 'X')",
      ),
    ).rejects.toThrow(/check constraint/);

    await insertItem({ asset_kind: "token", chain: "base", address: "0x4200000000000000000000000000000000000006", asset_key: TOKEN_KEY, label: "WETH" });
    await pool.query(
      `INSERT INTO price_alerts (asset_kind, chain, address, asset_key, label, condition, value,
         reference_price, trigger_price, direction, origin)
       VALUES ('token', 'base', '0x4200000000000000000000000000000000000006', $1, 'WETH', 'above', 4000, 3500, 4000, 'above', 'app')`,
      [TOKEN_KEY],
    );
  }, 180_000);

  it("applies 185 as the next increment, keeps the 184 rows, and re-running is a no-op", async () => {
    copyFileSync(path.join(SOURCE_DIR, MIGRATION_185), path.join(stagingDir, MIGRATION_185));
    const first = await runMigrationsWithProgress({ pool, migrationsDir: stagingDir });
    expect(first.applied).toBe(1);
    expect(first.files).toEqual([MIGRATION_185]);
    expect(await schemaVersion()).toBe(185);

    const items = await pool.query<{ asset_kind: string; asset_key: string; quote_asset: string | null }>(
      "SELECT asset_kind, asset_key, quote_asset FROM watchlist_items",
    );
    expect(items.rows).toEqual([{ asset_kind: "token", asset_key: TOKEN_KEY, quote_asset: null }]);
    const alerts = await pool.query<{ asset_kind: string; value: string; quote_asset: string | null }>(
      "SELECT asset_kind, value::text AS value, quote_asset FROM price_alerts",
    );
    expect(alerts.rows).toEqual([{ asset_kind: "token", value: "4000", quote_asset: null }]);

    const second = await runMigrationsWithProgress({ pool, migrationsDir: stagingDir });
    expect(second.applied).toBe(0);
    const sql = readFileSync(path.join(SOURCE_DIR, MIGRATION_185), "utf-8");
    await expect(pool.query(sql)).resolves.toBeDefined();
  }, 180_000);

  it("accepts a Lighter perp and a Lighter spot market in both tables", async () => {
    await insertItem(LIGHTER_ITEM);
    await insertItem({ asset_kind: "lighter_spot", chain: "rhc", address: "2048", asset_key: "lighter:rhc:2048", label: "ETH/USDG", quote_asset: "USDG" });
    await insertAlert();
    await insertAlert({ asset_kind: "lighter_spot", chain: "core", address: "2048", asset_key: "lighter:core:2048", label: "ETH/USDC", quote_asset: "USDC" });
    const kinds = await pool.query<{ asset_kind: string }>("SELECT asset_kind FROM watchlist_items ORDER BY asset_key");
    expect(kinds.rows.map((r) => r.asset_kind)).toEqual(["token", "lighter_perp", "lighter_spot"]);
  });

  it("refuses an unknown kind and a Lighter row outside core and rhc", async () => {
    await expect(insertAlert({ asset_kind: "cex", asset_key: "lighter:rhc:9" })).rejects.toThrow(/check constraint/);
    await expect(insertItem({ ...LIGHTER_ITEM, asset_kind: "pool", asset_key: "x:1" })).rejects.toThrow(/check constraint/);
    await expect(insertAlert({ chain: "testnet", asset_key: "lighter:testnet:1" })).rejects.toThrow(/price_alerts_kind_shape_chk/);
    await expect(insertItem({ ...LIGHTER_ITEM, chain: "base", asset_key: "lighter:base:4" })).rejects.toThrow(/watchlist_items_kind_shape_chk/);
  });

  it("refuses a Lighter key that does not match its environment and market id", async () => {
    await expect(insertAlert({ asset_key: "lighter:core:1" })).rejects.toThrow(/price_alerts_kind_shape_chk/);
    await expect(insertItem({ ...LIGHTER_ITEM, address: "5" })).rejects.toThrow(/watchlist_items_kind_shape_chk/);
    await expect(insertItem({ ...LIGHTER_ITEM, address: "65536", asset_key: "lighter:core:65536" })).rejects.toThrow(/watchlist_items_kind_shape_chk/);
    await expect(insertItem({ ...LIGHTER_ITEM, address: "04", asset_key: "lighter:core:04" })).rejects.toThrow(/watchlist_items_kind_shape_chk/);
  });

  it("requires a quote asset on a Lighter row and none on a token row", async () => {
    await expect(insertAlert({ quote_asset: null, asset_key: "lighter:rhc:1" })).rejects.toThrow(/price_alerts_kind_shape_chk/);
    await expect(insertAlert({ quote_asset: "US DG" })).rejects.toThrow(/price_alerts_quote_asset_check/);
    await expect(
      insertItem({ asset_kind: "token", chain: "base", address: "0xabc", asset_key: "base:0xabc", label: "T", quote_asset: "USD" }),
    ).rejects.toThrow(/watchlist_items_kind_shape_chk/);
  });
});
