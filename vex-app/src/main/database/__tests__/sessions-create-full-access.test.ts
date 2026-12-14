/**
 * `createSessionWithClient` and the spending limits' first confirmation
 * (owner decision, 2026-12-14): main refuses to create a Full-access session,
 * agent or mission, until the person has confirmed the limits once. Limits
 * that cannot be read refuse too. A refusal writes nothing, not even a BEGIN.
 * Restricted never reads the limits.
 *
 * A fake `pg.Client` answers by SQL, so each case says only what the
 * spending-limits row looks like.
 */

import { Client } from "pg";
import { describe, expect, it, vi } from "vitest";
import type { SessionCreateInput } from "@shared/schemas/sessions.js";

vi.mock("../../logger/index.js", () => ({
  log: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));
vi.mock("../db-config.js", () => ({ buildPoolConfig: () => ({}) }));

const mod = await import("../sessions-db.js");

const SID = "00000000-0000-4000-8000-000000000001";

type LimitsAnswer = "confirmed" | "unconfirmed" | "missing" | "throws";

function limitsRows(answer: LimitsAnswer): Record<string, unknown>[] {
  if (answer === "missing") return [];
  return [
    {
      per_trade_usd: "100",
      daily_usd: "500",
      paused: false,
      confirmed_at: answer === "confirmed" ? new Date("2026-12-14T09:00:00.000Z") : null,
      revision: 1,
      updated_at: new Date("2026-12-14T09:00:00.000Z"),
    },
  ];
}

function fakeClient(limits: LimitsAnswer, mode: "agent" | "mission", permission: "restricted" | "full") {
  const query = vi.fn(async (sql: string, _params?: unknown[]) => {
    if (sql.includes("FROM spend_limits")) {
      if (limits === "throws") throw new Error("spend_limits is unreachable");
      return { rows: limitsRows(limits), rowCount: limits === "missing" ? 0 : 1 };
    }
    if (sql.includes("SELECT") && sql.includes("FROM sessions")) {
      return {
        rows: [
          {
            id: SID,
            scope: "vex_app",
            mode,
            permission,
            title: "S",
            initial_goal: null,
            started_at: new Date(0),
            ended_at: null,
            pinned_at: null,
          },
        ],
        rowCount: 1,
      };
    }
    return { rows: [], rowCount: 1 };
  });
  return { client: Object.assign(new Client(), { query }), sqls: () => query.mock.calls.map((c) => c[0]) };
}

function input(mode: "agent" | "mission", permission: "restricted" | "full"): SessionCreateInput {
  return mode === "mission"
    ? { mode: "mission", name: "M", permission, selectedEvmWalletId: null, selectedSolanaWalletId: null }
    : { mode: "agent", name: "A", permission, selectedEvmWalletId: null, selectedSolanaWalletId: null };
}

async function create(limits: LimitsAnswer, mode: "agent" | "mission", permission: "restricted" | "full") {
  const fake = fakeClient(limits, mode, permission);
  const result = await mod.createSessionWithClient(
    fake.client,
    SID,
    input(mode, permission),
    { evm: null, solana: null },
    "corr-create",
  );
  return { result, sqls: fake.sqls() };
}

describe("createSessionWithClient - Full access waits for the spending limits", () => {
  for (const mode of ["agent", "mission"] as const) {
    it(`a Full-access ${mode} session is refused while the limits were never confirmed, and nothing is written`, async () => {
      const { result, sqls } = await create("unconfirmed", mode, "full");
      expect(result).toEqual({
        ok: false,
        error: expect.objectContaining({
          code: "spend.confirmation_required",
          domain: "internal",
          correlationId: "corr-create",
          retryable: false,
          userActionable: true,
          details: { reason: "unconfirmed" },
        }),
      });
      // The limits read is the only statement: no BEGIN, no INSERT.
      expect(sqls).toHaveLength(1);
      expect(sqls[0]).toMatch(/FROM spend_limits/);
    });

    it(`a Full-access ${mode} session is created once the limits were confirmed`, async () => {
      const { result, sqls } = await create("confirmed", mode, "full");
      expect(result).toMatchObject({ ok: true, data: { id: SID, mode, permission: "full" } });
      expect(sqls[0]).toMatch(/FROM spend_limits/);
      const insert = sqls.find((sql) => sql.includes("INSERT INTO sessions"));
      expect(insert).toBeDefined();
      expect(sqls.some((sql) => sql.includes("INSERT INTO missions"))).toBe(mode === "mission");
      expect(sqls.at(-1)).toBe("COMMIT");
    });

    it(`a Restricted ${mode} session never reads the limits, whatever they are`, async () => {
      for (const limits of ["unconfirmed", "missing", "throws"] as const) {
        const { result, sqls } = await create(limits, mode, "restricted");
        expect(result).toMatchObject({ ok: true, data: { permission: "restricted" } });
        expect(sqls.some((sql) => sql.includes("spend_limits"))).toBe(false);
      }
    });
  }

  it("a missing limits row refuses as unreadable (fail closed)", async () => {
    const { result, sqls } = await create("missing", "agent", "full");
    expect(result).toMatchObject({
      ok: false,
      error: { code: "spend.confirmation_required", details: { reason: "unreadable" } },
    });
    expect(sqls.some((sql) => sql.includes("INSERT"))).toBe(false);
  });

  it("a failed limits read refuses as unreadable (fail closed)", async () => {
    const { result, sqls } = await create("throws", "mission", "full");
    expect(result).toMatchObject({
      ok: false,
      error: { code: "spend.confirmation_required", details: { reason: "unreadable" } },
    });
    expect(sqls.some((sql) => sql.includes("INSERT"))).toBe(false);
  });
});
