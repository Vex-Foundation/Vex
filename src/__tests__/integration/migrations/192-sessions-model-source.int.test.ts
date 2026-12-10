/**
 * Integration: migration 192 applies ON TOP OF a schema that stands at 191
 * with existing session picks, keeps them intact (no source = the default),
 * is idempotent, refuses a source without a pick or in an unknown shape, and
 * the engine repo round-trips a chat's chosen key through the real column.
 *
 * Mechanism (the 182 template): a second, disposable database inside the
 * suite's testcontainer, the real `runMigrationsWithProgress` pointed at a
 * staging directory holding only the files at or below 191, then 192 copied
 * in and the runner invoked again. Nothing is stubbed.
 */

import { describe, it, expect, afterAll, beforeAll } from "vitest";
import { copyFileSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import pg from "pg";

import { runMigrationsWithProgress } from "../../../lib/db/migrate-runner.js";
import { getVexAgentMigrationsDir } from "@utils/package-assets.js";

const SOURCE_DIR = getVexAgentMigrationsDir();
const TARGET_DB = "vex_192_probe";
const MIGRATION_192 = "192_sessions_model_source.sql";

let pool: pg.Pool;
let stagingDir: string;

function filesUpTo(maxVersion: number): string[] {
  return readdirSync(SOURCE_DIR)
    .filter((f) => f.endsWith(".sql") && /^\d{3}_/.test(f))
    .filter((f) => Number.parseInt(f.slice(0, 3), 10) <= maxVersion)
    .sort();
}

async function schemaVersion(): Promise<number> {
  const res = await pool.query<{ v: string }>(
    "SELECT COALESCE(MAX(version), 0)::text AS v FROM schema_version",
  );
  return Number(res.rows[0]?.v ?? "0");
}

async function sourceColumn(): Promise<string[]> {
  const res = await pool.query<{ column_name: string }>(
    `SELECT column_name FROM information_schema.columns
      WHERE table_name = 'sessions' AND column_name = 'model_source'`,
  );
  return res.rows.map((r) => r.column_name);
}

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
  stagingDir = mkdtempSync(path.join(tmpdir(), "vex-192-"));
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

describe("migration 192 on a schema that stands at 191", () => {
  it("reaches 191 with no source column, and seeds a picked and an unpicked session", async () => {
    const upTo191 = filesUpTo(191);
    for (const f of upTo191) copyFileSync(path.join(SOURCE_DIR, f), path.join(stagingDir, f));
    const result = await runMigrationsWithProgress({ pool, migrationsDir: stagingDir });
    expect(result.applied).toBe(upTo191.length);
    expect(await schemaVersion()).toBe(191);
    expect(await sourceColumn()).toEqual([]);

    await pool.query(
      `INSERT INTO sessions (id, mode, permission) VALUES
         ('s-picked', 'agent', 'full'),
         ('s-plain', 'agent', 'restricted')`,
    );
    await pool.query(
      `UPDATE sessions SET model_provider = 'openrouter', model_id = 'openai/gpt-5',
              model_updated_at = now() WHERE id = 's-picked'`,
    );
  }, 180_000);

  it("applies 192 as the next increment, keeps the picks on the default, and re-running is a no-op", async () => {
    copyFileSync(path.join(SOURCE_DIR, MIGRATION_192), path.join(stagingDir, MIGRATION_192));
    const first = await runMigrationsWithProgress({ pool, migrationsDir: stagingDir });
    expect(first.applied).toBe(1);
    expect(first.files).toEqual([MIGRATION_192]);
    expect(await schemaVersion()).toBe(192);
    expect(await sourceColumn()).toEqual(["model_source"]);

    const rows = await pool.query<{ id: string; model_id: string | null; model_source: string | null }>(
      "SELECT id, model_id, model_source FROM sessions ORDER BY id",
    );
    expect(rows.rows).toEqual([
      { id: "s-picked", model_id: "openai/gpt-5", model_source: null },
      { id: "s-plain", model_id: null, model_source: null },
    ]);

    const second = await runMigrationsWithProgress({ pool, migrationsDir: stagingDir });
    expect(second.applied).toBe(0);
    const sql = readFileSync(path.join(SOURCE_DIR, MIGRATION_192), "utf-8");
    await expect(pool.query(sql)).resolves.toBeDefined();
  }, 180_000);

  it("accepts a key id or vex on a pick, and refuses a source without a pick or in another shape", async () => {
    await pool.query("UPDATE sessions SET model_source = 'key:k_0123456789abcdef' WHERE id = 's-picked'");
    await pool.query("UPDATE sessions SET model_source = 'vex' WHERE id = 's-picked'");
    await pool.query("UPDATE sessions SET model_source = NULL WHERE id = 's-picked'");
    await expect(pool.query("UPDATE sessions SET model_source = 'vex' WHERE id = 's-plain'")).rejects.toThrow(
      /sessions_model_source_chk/,
    );
    for (const bad of ["key:", "key:has space", "openrouter", "KEY:k_1"]) {
      await expect(
        pool.query("UPDATE sessions SET model_source = $1 WHERE id = 's-picked'", [bad]),
      ).rejects.toThrow(/sessions_model_source_chk/);
    }
  });

  it("round-trips a chat's chosen key through the engine repo against the real column", async () => {
    const previous = process.env.VEX_DB_URL;
    const url = new URL(previous ?? "");
    url.pathname = `/${TARGET_DB}`;
    process.env.VEX_DB_URL = url.toString();
    try {
      const { closePool } = await import("@vex-agent/db/client.js");
      await closePool();
      const repo = await import("@vex-agent/db/repos/session-model.js");
      await repo.setSessionModel("s-picked", "openai-compatible", "llama-3.3-70b-versatile", {
        kind: "key",
        keyId: "k_groq",
      });
      expect(await repo.getSessionModel("s-picked")).toMatchObject({
        provider: "openai-compatible",
        modelId: "llama-3.3-70b-versatile",
        source: { kind: "key", keyId: "k_groq" },
      });

      await repo.setSessionModel("s-picked", "vexcloud", "openai/gpt-5", { kind: "vex" });
      expect((await repo.getSessionModel("s-picked"))?.source).toEqual({ kind: "vex" });

      // A pick without a source is the default again: the earlier source is cleared.
      await repo.setSessionModel("s-picked", "openrouter", "openai/gpt-5");
      const plain = await repo.getSessionModel("s-picked");
      expect(plain).toMatchObject({ provider: "openrouter", modelId: "openai/gpt-5" });
      expect(plain?.source).toBeUndefined();
      await closePool();
    } finally {
      process.env.VEX_DB_URL = previous;
    }
  });
});
