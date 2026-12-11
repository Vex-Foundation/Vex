/**
 * Integration: migration 190 (the member's own profile picture) and its repo
 * against real Postgres. The suite's database is already migrated by
 * globalSetup; this file re-applies 190 to prove it is idempotent, then proves
 * the table holds one picture at most, refuses a type or a size outside the
 * boundary's bounds, and that the repo stores, replaces, reads back and
 * removes the bytes unchanged.
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { closePool, execute, query, queryOne } from "@vex-agent/db/client.js";
import {
  clearProfilePicture,
  getProfilePicture,
  setProfilePicture,
} from "@vex-agent/db/repos/profile-picture.js";
import { getVexAgentMigrationsDir } from "@utils/package-assets.js";

const MIGRATION_190 = path.join(getVexAgentMigrationsDir(), "190_user_profile_picture.sql");
const MAX_BYTES = 200 * 1024;

/** `length` bytes that start with `head` (the rest zero). */
function bytesOf(head: readonly number[], length = 64): Uint8Array {
  const bytes = new Uint8Array(length);
  bytes.set(head);
  return bytes;
}

const JPEG = bytesOf([0xff, 0xd8, 0xff, 0xe0]);
const PNG = bytesOf([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

async function insertRow(over: Record<string, unknown> = {}): Promise<void> {
  const row = { id: 1, mime: "image/jpeg", bytes: Buffer.from(JPEG), ...over };
  const columns = Object.keys(row);
  await execute(
    `INSERT INTO user_profile_picture (${columns.join(", ")})
     VALUES (${columns.map((_, i) => `$${i + 1}`).join(", ")})`,
    Object.values(row),
  );
}

beforeEach(async () => {
  await execute("DELETE FROM user_profile_picture");
});

afterAll(async () => {
  await execute("DELETE FROM user_profile_picture");
  await closePool();
});

describe("migration 190: user_profile_picture", () => {
  it("re-applies without error (idempotent DDL)", async () => {
    await execute(readFileSync(MIGRATION_190, "utf8"));
    await execute(readFileSync(MIGRATION_190, "utf8"));
    const tables = await query<{ table_name: string }>(
      "SELECT table_name FROM information_schema.tables WHERE table_name = 'user_profile_picture'",
    );
    expect(tables.map((t) => t.table_name)).toEqual(["user_profile_picture"]);
  });

  it("starts empty: no picture is set", async () => {
    expect(await getProfilePicture()).toBeNull();
  });

  it("holds one picture at most: only id 1, once", async () => {
    await expect(insertRow({ id: 2 })).rejects.toThrow(/user_profile_picture_singleton/);
    await insertRow();
    await expect(insertRow()).rejects.toThrow(/user_profile_picture_pkey/);
  });

  it("refuses a type other than JPEG, PNG or WebP", async () => {
    for (const mime of ["image/gif", "image/svg+xml", "text/html", ""]) {
      await expect(insertRow({ mime })).rejects.toThrow(/user_profile_picture_mime_chk/);
    }
    await insertRow({ mime: "image/webp" });
  });

  it("refuses empty bytes and anything over 200 KB", async () => {
    await expect(insertRow({ bytes: Buffer.alloc(0) })).rejects.toThrow(/user_profile_picture_size_chk/);
    await expect(insertRow({ bytes: Buffer.alloc(MAX_BYTES + 1) })).rejects.toThrow(
      /user_profile_picture_size_chk/,
    );
    await insertRow({ bytes: Buffer.alloc(MAX_BYTES) });
  });
});

describe("the profile picture repo against 190", () => {
  it("stores a picture and reads the same bytes and type back", async () => {
    await setProfilePicture({ mime: "image/png", bytes: PNG });
    const stored = await getProfilePicture();
    if (stored === null) throw new Error("expected the picture");
    expect(stored.mime).toBe("image/png");
    expect(Array.from(stored.bytes)).toEqual(Array.from(PNG));
    expect(stored.updatedAt).toBeInstanceOf(Date);
  });

  it("replaces the picture in place: one row, the new bytes, a newer time", async () => {
    await setProfilePicture({ mime: "image/png", bytes: PNG });
    const first = await getProfilePicture();
    await setProfilePicture({ mime: "image/jpeg", bytes: JPEG });
    const rows = await queryOne<{ n: string }>("SELECT COUNT(*)::text AS n FROM user_profile_picture");
    expect(rows?.n).toBe("1");
    const second = await getProfilePicture();
    if (first === null || second === null) throw new Error("expected the picture");
    expect(second.mime).toBe("image/jpeg");
    expect(Array.from(second.bytes)).toEqual(Array.from(JPEG));
    expect(second.updatedAt.getTime()).toBeGreaterThanOrEqual(first.updatedAt.getTime());
  });

  it("a refused write keeps the earlier picture", async () => {
    await setProfilePicture({ mime: "image/png", bytes: PNG });
    await expect(setProfilePicture({ mime: "image/jpeg", bytes: new Uint8Array(MAX_BYTES + 1) })).rejects.toThrow(
      /user_profile_picture_size_chk/,
    );
    const kept = await getProfilePicture();
    expect(kept?.mime).toBe("image/png");
  });

  it("clear removes the picture; clearing none is a no-op", async () => {
    await setProfilePicture({ mime: "image/jpeg", bytes: JPEG });
    await clearProfilePicture();
    expect(await getProfilePicture()).toBeNull();
    await clearProfilePicture();
    expect(await getProfilePicture()).toBeNull();
  });
});
