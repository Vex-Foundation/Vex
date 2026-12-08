/**
 * Integration: migration 186 (the user's time zone on the soul row) against
 * real Postgres. The suite's database is already migrated by globalSetup; this
 * file re-applies 186 to prove it is idempotent, then proves the column
 * defaults to null and the CHECK refuses a blank or over-long zone.
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { closePool, execute, query, queryOne } from "@vex-agent/db/client.js";
import { getVexAgentMigrationsDir } from "@utils/package-assets.js";

const MIGRATION_186 = path.join(getVexAgentMigrationsDir(), "186_soul_user_timezone.sql");

async function setZone(zone: string | null): Promise<void> {
  await execute("UPDATE soul SET user_timezone = $1 WHERE id = 1", [zone]);
}

// A full reset in an earlier file of this lane (`resetDb` TRUNCATEs every
// table) removes the singleton row migration 001 seeds, so restore it.
beforeEach(async () => {
  await execute("INSERT INTO soul (id) VALUES (1) ON CONFLICT DO NOTHING");
  await setZone(null);
});

afterAll(async () => {
  await setZone(null);
  await closePool();
});

describe("migration 186: soul.user_timezone", () => {
  it("re-applies without error (idempotent DDL)", async () => {
    await execute(readFileSync(MIGRATION_186, "utf8"));
    await execute(readFileSync(MIGRATION_186, "utf8"));
    const constraints = await query<{ conname: string }>(
      `SELECT conname FROM pg_constraint
        WHERE conrelid = 'soul'::regclass AND conname = 'soul_user_timezone_shape'`,
    );
    expect(constraints).toHaveLength(1);
  });

  it("adds a nullable column that defaults to null", async () => {
    const column = await queryOne<{ is_nullable: string; column_default: string | null }>(
      `SELECT is_nullable, column_default FROM information_schema.columns
        WHERE table_name = 'soul' AND column_name = 'user_timezone'`,
    );
    expect(column).toEqual({ is_nullable: "YES", column_default: null });
    const row = await queryOne<{ user_timezone: string | null }>(
      "SELECT user_timezone FROM soul WHERE id = 1",
    );
    expect(row?.user_timezone).toBeNull();
  });

  it("stores a zone name", async () => {
    await setZone("Africa/Lagos");
    const row = await queryOne<{ user_timezone: string | null }>(
      "SELECT user_timezone FROM soul WHERE id = 1",
    );
    expect(row?.user_timezone).toBe("Africa/Lagos");
  });

  it("refuses a blank zone", async () => {
    await expect(setZone("")).rejects.toThrow(/soul_user_timezone_shape/);
    await expect(setZone("   ")).rejects.toThrow(/soul_user_timezone_shape/);
  });

  it("refuses a zone longer than 64 characters", async () => {
    await expect(setZone("A".repeat(65))).rejects.toThrow(/soul_user_timezone_shape/);
    await setZone("A".repeat(64));
  });
});
