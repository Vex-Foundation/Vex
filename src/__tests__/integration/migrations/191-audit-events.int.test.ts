/**
 * Integration: migration 191 (the append-only audit log) and its repo against
 * real Postgres. The suite's database is already migrated by globalSetup; this
 * file re-applies 191 to prove it is idempotent, proves the trigger refuses an
 * UPDATE, a DELETE and a TRUNCATE, that every CHECK refuses what it must, and
 * that the writer records inside a caller's transaction without ever failing
 * it, and outside one without throwing.
 *
 * The table cannot be emptied between tests (that is the point), so every test
 * writes rows under its own entity id and reads only those.
 */

import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

import { closePool, execute, query, queryOne, withTransaction } from "@vex-agent/db/client.js";
import { listAuditEvents, recordAuditEvent } from "@vex-agent/db/repos/audit-events.js";
import { getVexAgentMigrationsDir } from "@utils/package-assets.js";

const MIGRATION_191 = path.join(getVexAgentMigrationsDir(), "191_audit_events.sql");

async function insertRow(over: Record<string, unknown> = {}): Promise<string> {
  const row = {
    entity_type: "wallet",
    entity_id: `test-${randomUUID()}`,
    action: "created",
    actor_type: "user",
    ...over,
  };
  const columns = Object.keys(row);
  const inserted = await queryOne<{ id: string }>(
    `INSERT INTO audit_events (${columns.join(", ")})
     VALUES (${columns.map((_, i) => `$${String(i + 1)}`).join(", ")}) RETURNING id`,
    Object.values(row),
  );
  if (inserted === null) throw new Error("no row");
  return inserted.id;
}

async function rowsFor(entityId: string): Promise<Array<{ action: string; details: unknown }>> {
  return query<{ action: string; details: unknown }>(
    "SELECT action, details FROM audit_events WHERE entity_id = $1 ORDER BY seq",
    [entityId],
  );
}

afterAll(async () => {
  await execute("DROP TABLE IF EXISTS audit_test_change");
  await closePool();
});

describe("migration 191: audit_events", () => {
  it("re-applies without error (idempotent DDL)", async () => {
    await execute(readFileSync(MIGRATION_191, "utf8"));
    await execute(readFileSync(MIGRATION_191, "utf8"));
    const triggers = await query<{ tgname: string }>(
      `SELECT tgname FROM pg_trigger
        WHERE tgrelid = 'audit_events'::regclass AND NOT tgisinternal ORDER BY tgname`,
    );
    expect(triggers.map((t) => t.tgname)).toEqual(["audit_events_append_only", "audit_events_no_truncate"]);
  });

  it("refuses an UPDATE and a DELETE, and the row stays as written", async () => {
    const id = await insertRow({ from_state: "unverified", to_state: "verified", action: "verified" });
    await expect(execute("UPDATE audit_events SET action = 'removed' WHERE id = $1", [id])).rejects.toThrow(
      /UPDATE on "audit_events" is not allowed/,
    );
    await expect(execute("DELETE FROM audit_events WHERE id = $1", [id])).rejects.toThrow(
      /DELETE on "audit_events" is not allowed/,
    );
    const row = await queryOne<{ action: string; to_state: string }>(
      "SELECT action, to_state FROM audit_events WHERE id = $1",
      [id],
    );
    expect(row).toEqual({ action: "verified", to_state: "verified" });
  });

  it("refuses a TRUNCATE", async () => {
    await insertRow();
    await expect(execute("TRUNCATE audit_events")).rejects.toThrow(/TRUNCATE on "audit_events" is not allowed/);
    const count = await queryOne<{ n: string }>("SELECT COUNT(*)::text AS n FROM audit_events");
    expect(Number(count?.n)).toBeGreaterThan(0);
  });

  it("orders rows by a seq that only grows", async () => {
    const entity = `test-${randomUUID()}`;
    await insertRow({ entity_id: entity, action: "created" });
    await insertRow({ entity_id: entity, action: "renamed" });
    const seqs = await query<{ seq: string }>("SELECT seq FROM audit_events WHERE entity_id = $1 ORDER BY seq", [
      entity,
    ]);
    expect(seqs).toHaveLength(2);
    const [first, second] = seqs.map((s) => Number(s.seq));
    expect(second).toBeGreaterThan(first ?? Number.POSITIVE_INFINITY);
  });

  it("refuses a code that is not snake_case, an unknown actor, or a blank id", async () => {
    await expect(insertRow({ entity_type: "Wallet" })).rejects.toThrow(/check constraint/);
    await expect(insertRow({ action: "renamed!" })).rejects.toThrow(/check constraint/);
    await expect(insertRow({ actor_type: "admin" })).rejects.toThrow(/check constraint/);
    await expect(insertRow({ entity_id: "" })).rejects.toThrow(/check constraint/);
  });

  it("names a service exactly when the actor is one", async () => {
    await expect(insertRow({ actor_type: "service" })).rejects.toThrow(/audit_events_actor_service_chk/);
    await expect(insertRow({ actor_service: "approval_sweep" })).rejects.toThrow(/audit_events_actor_service_chk/);
    await insertRow({ actor_type: "service", actor_service: "approval_sweep", action: "expired" });
  });

  it("keeps a move whole: both states or neither", async () => {
    await expect(insertRow({ from_state: "restricted" })).rejects.toThrow(/audit_events_states_chk/);
    await expect(insertRow({ to_state: "full" })).rejects.toThrow(/audit_events_states_chk/);
  });

  it("keeps details a JSON object", async () => {
    await expect(insertRow({ details: JSON.stringify(["mainnet"]) })).rejects.toThrow(
      /audit_events_details_object_chk/,
    );
  });

  it("makes a replayed idempotent write a no-op", async () => {
    const key = `test-${randomUUID()}`;
    await insertRow({ idempotency_key: key });
    await expect(insertRow({ idempotency_key: key })).rejects.toThrow(/audit_events_idempotency_key/);
  });
});

describe("recordAuditEvent and listAuditEvents", () => {
  it("writes a user's change with its public details, and drops the rest", async () => {
    const entityId = `test-${randomUUID()}`;
    const written = await recordAuditEvent({
      entityType: "exchange_key",
      entityId,
      action: "verified",
      from: "unverified",
      to: "verified",
      actor: "user",
      details: { network: "mainnet", venue: "lighter", reason: "0x".concat("ab".repeat(32)) },
    });
    expect(written).toBe(true);
    expect(await rowsFor(entityId)).toEqual([
      { action: "verified", details: { network: "mainnet", venue: "lighter" } },
    ]);
  });

  it("commits with the caller's transaction and rolls back with it", async () => {
    const committed = `test-${randomUUID()}`;
    const rolledBack = `test-${randomUUID()}`;
    await withTransaction(async (tx) => {
      expect(await recordAuditEvent({ entityType: "mission", entityId: committed, action: "accepted", actor: "user" }, { tx })).toBe(true);
    });
    await expect(
      withTransaction(async (tx) => {
        await recordAuditEvent({ entityType: "mission", entityId: rolledBack, action: "accepted", actor: "user" }, { tx });
        throw new Error("the change failed");
      }),
    ).rejects.toThrow("the change failed");
    expect(await rowsFor(committed)).toHaveLength(1);
    expect(await rowsFor(rolledBack)).toHaveLength(0);
  });

  it("never fails the caller's transaction when its own insert fails", async () => {
    await execute("CREATE TABLE IF NOT EXISTS audit_test_change (id TEXT PRIMARY KEY)");
    const change = `test-${randomUUID()}`;
    const key = `test-${randomUUID()}`;
    await insertRow({ idempotency_key: key });
    // A statement-level failure inside the audit insert: an id over the
    // column's CHECK. The savepoint undoes it alone.
    const outcome = await withTransaction(async (tx) => {
      await tx.query("INSERT INTO audit_test_change (id) VALUES ($1)", [change]);
      const written = await recordAuditEvent(
        { entityType: "wallet", entityId: "w".repeat(201), action: "created", actor: "user" },
        { tx },
      );
      await tx.query("INSERT INTO audit_test_change (id) VALUES ($1)", [`${change}-after`]);
      return written;
    });
    expect(outcome).toBe(false);
    const kept = await query<{ id: string }>("SELECT id FROM audit_test_change WHERE id LIKE $1 ORDER BY id", [
      `${change}%`,
    ]);
    expect(kept.map((k) => k.id)).toEqual([change, `${change}-after`]);
  });

  it("returns false outside a transaction instead of throwing", async () => {
    await expect(
      recordAuditEvent({ entityType: "wallet", entityId: "w".repeat(201), action: "created", actor: "user" }),
    ).resolves.toBe(false);
  });

  it("refuses an id that looks like a secret, writing nothing", async () => {
    const secretShaped = "ab".repeat(40);
    await expect(
      recordAuditEvent({ entityType: "exchange_key", entityId: secretShaped, action: "registered", actor: "user" }),
    ).resolves.toBe(false);
    expect(await rowsFor(secretShaped)).toHaveLength(0);
  });

  it("records the agent and a named service", async () => {
    const entityId = `test-${randomUUID()}`;
    await recordAuditEvent({ entityType: "price_alert", entityId, action: "set", actor: "agent" });
    await recordAuditEvent({
      entityType: "price_alert",
      entityId,
      action: "cancelled",
      actor: { service: "vex_inference" },
    });
    const rows = await query<{ actor_type: string; actor_service: string | null }>(
      "SELECT actor_type, actor_service FROM audit_events WHERE entity_id = $1 ORDER BY seq",
      [entityId],
    );
    expect(rows).toEqual([
      { actor_type: "agent", actor_service: null },
      { actor_type: "service", actor_service: "vex_inference" },
    ]);
  });

  it("pages newest first by seq, and filters by group", async () => {
    const ids: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      const entityId = `test-${randomUUID()}`;
      ids.push(entityId);
      await recordAuditEvent({ entityType: "followed_wallet", entityId, action: "added", actor: "user" });
    }
    const pause = `test-${randomUUID()}`;
    await recordAuditEvent({ entityType: "lighter_trading", entityId: pause, action: "disabled", actor: "user" });

    const first = await listAuditEvents({ group: "watchlist", before: null, limit: 2 });
    expect(first.items.map((i) => i.entityId)).toEqual([ids[2], ids[1]]);
    expect(first.next).toBe(first.items[1]?.seq);
    const second = await listAuditEvents({ group: "watchlist", before: first.next, limit: 2 });
    expect(second.items[0]?.entityId).toBe(ids[0]);
    expect(second.items.every((i) => i.entityType !== "lighter_trading")).toBe(true);

    const all = await listAuditEvents({ group: null, before: null, limit: 1 });
    expect(all.items[0]?.entityId).toBe(pause);
    expect(all.items[0]?.at).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });
});
