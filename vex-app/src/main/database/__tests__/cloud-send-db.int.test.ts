/** What "Send to VEX Cloud" reads, against the real tables. */

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../logger/index.js", () => ({
  log: { debug: (): void => undefined, info: (): void => undefined, warn: (): void => undefined, error: (): void => undefined },
}));
vi.mock("../db-config.js", () => ({
  buildPoolConfig: async () => {
    const url = new URL(process.env.VEX_DB_URL ?? "");
    return {
      host: url.hostname,
      port: Number(url.port),
      database: url.pathname.replace(/^\//, ""),
      user: decodeURIComponent(url.username),
      password: decodeURIComponent(url.password),
    };
  },
}));

import { execute, query } from "@vex-agent/db/client.js";
import { readDrafts } from "../../cloud-send/sources.js";
import { LISTED, readChats, readMemories, readMissions, readStoredSummary, readWrittenMessages } from "../cloud-send-db.js";

function data<T>(read: { ok: true; data: T } | { ok: false }): T {
  if (!read.ok) throw new Error("read failed");
  return read.data;
}

async function session(id: string, over: { mode?: string; scope?: string; summary?: string; deleted?: boolean } = {}): Promise<void> {
  await execute(
    `INSERT INTO sessions (id, scope, mode, summary, title, deleted_at)
     VALUES ($1, $2, $3, $4, $1, CASE WHEN $5 THEN now() END)`,
    [id, over.scope ?? "vex_app", over.mode ?? "agent", over.summary ?? null, over.deleted ?? false],
  );
}

let clock = 0;
async function message(sessionId: string, role: string, content: string, over: { type?: string | null; calls?: string; table?: string } = {}): Promise<number> {
  const rows = await query<{ id: number }>(
    `INSERT INTO messages (session_id, role, content, message_type, tool_calls, created_at)
     VALUES ($1, $2, $3, $4, $5::jsonb, timestamptz '2026-12-01' + make_interval(secs => $6)) RETURNING id`,
    [sessionId, role, content, over.type === undefined ? "chat" : over.type, over.calls ?? null, ++clock],
  );
  return rows[0]?.id ?? 0;
}

async function memory(summary: string, status = "active", expired = false, pinned = false): Promise<string> {
  const rows = await query<{ id: string }>(
    `INSERT INTO knowledge_entries (kind, title, summary, content_md, content_hash, embedding_model, embedding_dim, embedding, status, pinned, valid_until)
     VALUES ('lesson', 'T', $1, 'body', md5($1), 'm', 768, array_fill(0, ARRAY[768])::vector, $2, $4,
             CASE WHEN $3 THEN now() - interval '1 day' ELSE now() + interval '1 day' END)
     RETURNING id::text AS id`,
    [summary, status, expired, pinned],
  );
  return rows[0]?.id ?? "";
}

beforeEach(async () => {
  await execute(
    `TRUNCATE sessions, messages, messages_archive, missions, mission_runs, knowledge_entries,
              watchlist_items, price_alerts, followed_wallets, user_mcp_servers CASCADE`,
  );
});

describe("memories", () => {
  it("knows which are in use, and reads the same ones again by id", async () => {
    const used = await memory("used");
    const pinned = await memory("pinned", "active", true, true);
    const expired = await memory("expired", "active", true);
    const archived = await memory("archived", "archived");
    const rows = data(await readMemories());
    expect(new Set(rows.slice(0, 2).map((row) => String(row.id)))).toEqual(new Set([used, pinned]));
    expect(rows.map((row) => row.active)).toEqual([true, true, false, false]);
    expect(data(await readMemories([expired, archived, "nope"])).map((row) => row.active)).toEqual([false, false]);
    expect(await readDrafts("memory", [used])).toMatchObject({ more: false, drafts: [{ option: { id: used, state: "ready", text: "used" } }] });
  });

  it("lists a bounded number and says there are more", async () => {
    await execute(
      `INSERT INTO knowledge_entries (kind, title, summary, content_md, content_hash, embedding_model, embedding_dim, embedding)
       SELECT 'lesson', 'T', 's' || n, 'b', md5(n::text), 'm', 768, array_fill(0, ARRAY[768])::vector FROM generate_series(1, $1::int) n`,
      [LISTED.memories + 5],
    );
    const { drafts, more } = await readDrafts("memory");
    expect([drafts.length, more]).toEqual([LISTED.memories, true]);
  });
});

describe("chats", () => {
  it("lists the app's own chats and whether there is anything to summarize", async () => {
    await session("plain");
    await message("plain", "user", "Hello");
    await session("kept", { summary: "Kept." });
    await session("empty", { summary: "  " });
    await message("empty", "tool", "secret result");
    await message("empty", "assistant", "calling", { calls: '[{"id":"1","name":"x"}]' });
    await session("gone", { deleted: true });
    await session("project", { scope: "vex_studio" });
    await session("goal", { mode: "mission" });
    const rows = data(await readChats());
    expect(Object.fromEntries(rows.map((row) => [row.id, [row.hasSummary, row.hasText]]))).toEqual({
      plain: [false, true],
      kept: [true, false],
      empty: [false, false],
    });
    expect(data(await readChats(["plain", "gone", "project"])).map((row) => row.id)).toEqual(["plain"]);
    expect(data(await readStoredSummary("kept"))).toBe("Kept.");
    expect(data(await readStoredSummary("plain"))).toBeNull();
    for (const id of ["gone", "project", "goal", "nope"]) expect(data(await readStoredSummary(id))).toBeUndefined();
  });

  it("reads only what the user and VEX wrote, newest first, each once", async () => {
    await session("c");
    const first = await message("c", "user", "First, and long");
    await message("c", "assistant", "calling a tool", { calls: '[{"id":"1","name":"x"}]' });
    await message("c", "tool", "TOOL RESULT");
    await message("c", "system", "notice");
    await message("c", "user", "engine cue", { type: "approval_resolved" });
    await message("c", "assistant", "Answer", { type: null, calls: "[]" });
    await message("c", "user", "Steered", { type: "operator_interrupt" });
    // The shape a shortened chat leaves: the original archived, a stub live.
    await execute("INSERT INTO messages_archive SELECT * FROM messages WHERE id = $1", [first]).catch(async () => {
      await execute(
        `INSERT INTO messages_archive (id, session_id, role, content, message_type, created_at)
         SELECT id, session_id, role, content, message_type, created_at FROM messages WHERE id = $1`,
        [first],
      );
    });
    await execute("UPDATE messages SET content = 'stub' WHERE id = $1", [first]);
    expect(data(await readWrittenMessages("c", 10, 5))).toEqual([
      { role: "user", content: "Steer" },
      { role: "assistant", content: "Answe" },
      { role: "user", content: "First" },
    ]);
    expect(data(await readWrittenMessages("c", 1, 50))).toHaveLength(1);
  });
});

it("reads a mission's goal, and whether it still runs", async () => {
  await session("s", { mode: "mission" });
  await session("deleted", { mode: "mission", deleted: true });
  await execute(
    `INSERT INTO missions (id, root_session_id, title, goal) VALUES
       ('runs', 's', 'A', 'Goal A'), ('done', 's', NULL, 'Goal B'), ('blank', 's', 'C', ' '), ('lost', 'deleted', 'D', 'Goal D')`,
  );
  await execute(
    `INSERT INTO mission_runs (id, mission_id, session_id, status) VALUES ('r1', 'runs', 's', 'paused_wake'), ('r2', 'done', 's', 'completed')`,
  );
  const rows = data(await readMissions());
  expect(Object.fromEntries(rows.map((row) => [row.id, row.running]))).toEqual({ runs: true, done: false });
  expect(data(await readMissions(["done", "lost"]))).toEqual([{ id: "done", title: null, goal: "Goal B", running: false }]);
});

it("reads the other kinds from the stores their own pages use", async () => {
  const at = "0x00000000000000000000000000000000000000bb";
  await execute("INSERT INTO watchlist_items (asset_kind, chain, address, asset_key, label) VALUES ('token', 'base', $1, 'k', 'TEST')", [at]);
  await execute(
    `INSERT INTO price_alerts (asset_kind, chain, address, asset_key, label, quote_asset, condition, value, reference_price, trigger_price, direction, origin, status, triggered_at, triggered_price) VALUES
       ('lighter_perp', 'core', '1', 'lighter:core:1', 'BTC', 'USDC', 'above', 4000.50, 1, 1, 'above', 'app', 'active', NULL, NULL),
       ('lighter_perp', 'core', '1', 'lighter:core:1', 'BTC', 'USDC', 'above', 5000, 1, 1, 'above', 'app', 'triggered', now(), 1)`,
  );
  await execute("INSERT INTO followed_wallets (chain, chain_id, address, origin) VALUES ('base', 8453, $1, 'app')", [at]);
  await execute(
    "INSERT INTO user_mcp_servers (id, name, endpoint, network_scope, has_token) VALUES (gen_random_uuid(), 'Docs', 'https://mcp.example.com/sse', 'public', true)",
  );
  // Another file of the same run may have removed the one profile row.
  await execute(
    `INSERT INTO soul (id, user_display_name, user_timezone, user_style_preset) VALUES (1, 'Ada', 'Europe/Warsaw', 'concise')
     ON CONFLICT (id) DO UPDATE SET user_display_name = EXCLUDED.user_display_name,
       user_timezone = EXCLUDED.user_timezone, user_style_preset = EXCLUDED.user_style_preset`,
  );
  const built = async (kind: Parameters<typeof readDrafts>[0]) => (await readDrafts(kind)).drafts.map((draft) => draft.build());
  expect(await built("watchlist")).toEqual([{ item: { kind: "watchlist", asset: { type: "token", chain: "base", address: at }, label: "TEST" } }]);
  const alerts = await readDrafts("alert");
  expect(alerts.drafts.map((draft) => draft.option.state)).toEqual(["ready", "blocked"]);
  expect(alerts.drafts[0]?.build()).toMatchObject({ item: { value: "4000.50", asset: { type: "lighter", product: "perp", symbol: "BTC" } } });
  const again = await readDrafts("alert", [alerts.drafts[0]?.option.id ?? "", "not-an-id", "00000000-0000-4000-8000-000000000000"]);
  expect(again.drafts).toHaveLength(1);
  expect(await built("wallet")).toEqual([{ item: { kind: "wallet", chain: "base", address: at, label: null } }]);
  expect(await built("tool")).toEqual([{ item: { kind: "tool", name: "Docs", endpoint: "https://mcp.example.com/sse" } }]);
  expect(await built("profile")).toHaveLength(3);
});
