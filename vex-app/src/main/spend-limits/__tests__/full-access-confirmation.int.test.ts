/**
 * Full access waits for the spending limits, on a real Postgres (the
 * studio-postgres lane's database, never the owner's): owner decision
 * 2026-12-14, `vex-app/docs/SPEND_LIMITS.md` rule 10.
 *
 * Main's session create and branch and the engine's own `createSession`
 * refuse to make anything Full access while `spend_limits.confirmed_at` is
 * null or the row cannot be read, and write nothing; once the person has
 * confirmed (`writeSpendLimits({ confirm: true })`), they go through.
 * Restricted never reads the limits, and an existing Full session stays as
 * it was.
 */

import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../logger/index.js", () => ({
  log: {
    debug: (): void => undefined,
    info: (): void => undefined,
    warn: (): void => undefined,
    error: (): void => undefined,
  },
}));

vi.mock("../../database/db-config.js", () => ({
  buildPoolConfig: () => {
    const value = process.env.VEX_DB_URL;
    if (value === undefined || value === "") return Promise.resolve(null);
    const url = new URL(value);
    return Promise.resolve({
      host: url.hostname,
      port: Number(url.port),
      database: url.pathname.replace(/^\//, ""),
      user: decodeURIComponent(url.username),
      password: decodeURIComponent(url.password),
    });
  },
}));

import { execute, query, queryOne } from "@vex-agent/db/client.js";
import { createSession as engineCreateSession } from "@vex-agent/db/repos/sessions.js";
import {
  readSpendLimits,
  SpendConfirmationRequired,
  writeSpendLimits,
} from "@vex-agent/db/repos/spend-limits.js";
import { branchSession } from "../../database/sessions/branch.js";
import { createSession } from "../../database/sessions/create.js";

async function resetDb(): Promise<void> {
  const rows = await query<{ tablename: string }>(
    `SELECT tablename FROM pg_tables
      WHERE schemaname = 'public'
        AND tablename NOT IN ('schema_version', 'lighter_schema_marker', 'audit_events')`,
  );
  if (rows.length === 0) return;
  const tables = rows.map(({ tablename }) => `"${tablename}"`).join(", ");
  await execute(`TRUNCATE TABLE ${tables} RESTART IDENTITY CASCADE`);
}

/** Migration 193's seed: $100 / $500, not paused, never confirmed. */
async function seedUnconfirmed(): Promise<void> {
  await execute(
    `INSERT INTO spend_limits (id, per_trade_usd, daily_usd, paused, confirmed_at, revision)
     VALUES (1, 100, 500, false, NULL, 1)`,
  );
}

/** The person's first confirmation, through the repo the settings IPC uses. */
async function confirm(): Promise<void> {
  const current = await readSpendLimits();
  await writeSpendLimits({
    perTradeUsd: current.perTradeUsd,
    dailyUsd: current.dailyUsd,
    paused: current.paused,
    confirm: true,
    expectedRevision: current.revision,
  });
}

async function sessionCount(): Promise<number> {
  const row = await queryOne<{ n: string }>("SELECT COUNT(*)::text AS n FROM sessions");
  return Number(row?.n ?? "0");
}

/** A Full session made before the limits existed, with one message to branch at. */
async function existingFullSession(): Promise<{ readonly id: string; readonly messageId: number }> {
  const id = randomUUID();
  await execute(
    `INSERT INTO sessions (id, scope, mode, permission, title)
     VALUES ($1, 'vex_app', 'agent', 'full', 'before the limits')`,
    [id],
  );
  const message = await queryOne<{ id: number }>(
    "INSERT INTO messages (session_id, role, content) VALUES ($1, 'user', 'hello') RETURNING id",
    [id],
  );
  if (message === null) throw new Error("message insert returned nothing");
  return { id, messageId: message.id };
}

beforeEach(resetDb);

describe("creating a Full-access session waits for the first confirmation", () => {
  it("main refuses agent and mission creates while unconfirmed, writes nothing, then creates once confirmed", async () => {
    await seedUnconfirmed();
    for (const mode of ["agent", "mission"] as const) {
      const refused = await createSession({ mode, name: `full ${mode}`, permission: "full" }, undefined, "corr-int");
      expect(refused).toMatchObject({
        ok: false,
        error: { code: "spend.confirmation_required", correlationId: "corr-int", details: { reason: "unconfirmed" } },
      });
    }
    expect(await sessionCount()).toBe(0);
    const missions = await queryOne<{ n: string }>("SELECT COUNT(*)::text AS n FROM missions");
    expect(missions?.n).toBe("0");

    await confirm();
    for (const mode of ["agent", "mission"] as const) {
      const created = await createSession({ mode, name: `full ${mode}`, permission: "full" });
      expect(created).toMatchObject({ ok: true, data: { mode, permission: "full" } });
    }
    expect(await sessionCount()).toBe(2);
  });

  it("a missing limits row refuses as unreadable (fail closed); Restricted is created regardless", async () => {
    const refused = await createSession({ mode: "agent", name: "full", permission: "full" });
    expect(refused).toMatchObject({
      ok: false,
      error: { code: "spend.confirmation_required", details: { reason: "unreadable" } },
    });
    const restricted = await createSession({ mode: "agent", name: "restricted", permission: "restricted" });
    expect(restricted).toMatchObject({ ok: true, data: { permission: "restricted" } });
    expect(await sessionCount()).toBe(1);
  });

  it("the engine's own createSession refuses the same way", async () => {
    await seedUnconfirmed();
    await expect(engineCreateSession(randomUUID(), { permission: "full" })).rejects.toBeInstanceOf(
      SpendConfirmationRequired,
    );
    expect(await sessionCount()).toBe(0);
    await engineCreateSession(randomUUID(), { permission: "restricted" });
    expect(await sessionCount()).toBe(1);
    await confirm();
    await engineCreateSession(randomUUID(), { permission: "full" });
    expect(await sessionCount()).toBe(2);
  });
});

describe("branching a Full-access session waits for the first confirmation", () => {
  it("refuses while unconfirmed and leaves the existing Full session as it was, then branches once confirmed", async () => {
    await seedUnconfirmed();
    const source = await existingFullSession();

    const refused = await branchSession({ sourceId: source.id, messageId: source.messageId }, "corr-branch");
    expect(refused).toMatchObject({
      ok: false,
      error: { code: "spend.confirmation_required", correlationId: "corr-branch" },
    });
    expect(await sessionCount()).toBe(1);
    const stillFull = await queryOne<{ permission: string }>("SELECT permission FROM sessions WHERE id = $1", [source.id]);
    expect(stillFull?.permission).toBe("full");

    await confirm();
    const branched = await branchSession({ sourceId: source.id, messageId: source.messageId });
    expect(branched).toMatchObject({ ok: true, data: { outcome: "created", session: { permission: "full" } } });
    expect(await sessionCount()).toBe(2);
  });

  it("a Restricted session branches with the limits never confirmed", async () => {
    await seedUnconfirmed();
    const id = randomUUID();
    await execute(
      "INSERT INTO sessions (id, scope, mode, permission, title) VALUES ($1, 'vex_app', 'agent', 'restricted', 'r')",
      [id],
    );
    const message = await queryOne<{ id: number }>(
      "INSERT INTO messages (session_id, role, content) VALUES ($1, 'user', 'hello') RETURNING id",
      [id],
    );
    if (message === null) throw new Error("message insert returned nothing");
    const branched = await branchSession({ sourceId: id, messageId: message.id });
    expect(branched).toMatchObject({ ok: true, data: { outcome: "created", session: { permission: "restricted" } } });
  });
});
