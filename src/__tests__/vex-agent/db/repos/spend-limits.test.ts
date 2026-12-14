/**
 * The spend limits and ledger repos without a live Postgres: the SQL they
 * send, the compare-and-set refusal, input validation, and the change signal.
 *
 * Postgres's own behaviour (the seed, the CHECKs, the advisory lock under
 * real concurrency) is proved in
 * `src/__tests__/integration/migrations/193-spend-limits.int.test.ts`.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const sent: Array<{ sql: string; params: unknown[] }> = [];
let rows: Row[] = [];
let rowCount = 0;

const executor = {
  query: async (sql: string, params?: unknown[]) => {
    sent.push({ sql, params: params ?? [] });
    return { rows, rowCount };
  },
};

vi.mock("@vex-agent/db/client.js", () => ({
  getPool: () => executor,
  queryWith: async (exec: typeof executor, sql: string, params?: unknown[]) => (await exec.query(sql, params)).rows,
  queryOneWith: async (exec: typeof executor, sql: string, params?: unknown[]) => (await exec.query(sql, params)).rows[0] ?? null,
  executeWith: async (exec: typeof executor, sql: string, params?: unknown[]) => (await exec.query(sql, params)).rowCount,
  withTransaction: async <T>(fn: (client: typeof executor) => Promise<T>) => fn(executor),
}));

const limits = await import("@vex-agent/db/repos/spend-limits.js");
const ledger = await import("@vex-agent/db/repos/spend-ledger.js");
const changes = await import("@vex-agent/db/repos/spend-changes.js");

const STORED: Row = {
  per_trade_usd: "100",
  daily_usd: "500",
  paused: false,
  confirmed_at: null,
  revision: 1,
  updated_at: new Date("2026-12-14T00:00:00.000Z"),
};

beforeEach(() => {
  sent.length = 0;
  rows = [];
  rowCount = 0;
});

describe("migration 193", () => {
  const sql = readFileSync(resolve(process.cwd(), "src/vex-agent/db/migrations/193_spend_limits.sql"), "utf8");

  it("seeds the singleton at $100 per trade, $500 per day, not paused, never confirmed, revision 1", () => {
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS spend_limits");
    expect(sql).toMatch(/VALUES \(1, 100, 500, false, NULL, 1\)\s+ON CONFLICT \(id\) DO NOTHING/);
    expect(sql).toContain("CHECK (id = 1)");
  });

  it("creates the ledger with its three states, expiry and both indexes", () => {
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS spend_ledger");
    expect(sql).toContain("status IN ('reserved', 'committed', 'released')");
    expect(sql).toContain("INTERVAL '24 hours'");
    expect(sql).toContain("spend_ledger (created_at)");
    expect(sql).toContain("spend_ledger (status)");
    // Deleting a chat must not erase what it spent today.
    expect(sql).not.toMatch(/REFERENCES\s+sessions/i);
  });
});

describe("readSpendLimits", () => {
  it("maps the stored row", async () => {
    rows = [STORED];
    await expect(limits.readSpendLimits()).resolves.toEqual({
      perTradeUsd: 100,
      dailyUsd: 500,
      paused: false,
      confirmedAt: null,
      revision: 1,
      updatedAt: "2026-12-14T00:00:00.000Z",
    });
  });

  it("maps an off limit to null", async () => {
    rows = [{ ...STORED, per_trade_usd: null, daily_usd: null }];
    const read = await limits.readSpendLimits();
    expect(read.perTradeUsd).toBeNull();
    expect(read.dailyUsd).toBeNull();
  });

  it("throws when the seeded row is missing, so the guard fails closed", async () => {
    rows = [];
    await expect(limits.readSpendLimits()).rejects.toThrow(/missing/);
  });
});

describe("writeSpendLimits", () => {
  const input = { perTradeUsd: 50, dailyUsd: 250, paused: true, confirm: true, expectedRevision: 1 };

  it("is one compare-and-set statement on the revision", async () => {
    rows = [{ ...STORED, per_trade_usd: "50", daily_usd: "250", paused: true, revision: 2, confirmed_at: new Date("2026-12-14T01:00:00.000Z") }];
    const written = await limits.writeSpendLimits(input);
    expect(written.revision).toBe(2);
    expect(written.confirmedAt).toBe("2026-12-14T01:00:00.000Z");
    expect(sent).toHaveLength(1);
    expect(sent[0]?.sql).toContain("WHERE id = 1 AND revision = $5");
    expect(sent[0]?.sql).toContain("COALESCE(confirmed_at, NOW())");
    expect(sent[0]?.params).toEqual([50, 250, true, true, 1]);
  });

  it("throws SpendLimitsRevisionConflict carrying the current row on a stale revision", async () => {
    let call = 0;
    executor.query = async (sql: string, params?: unknown[]) => {
      sent.push({ sql, params: params ?? [] });
      call += 1;
      return call === 1 ? { rows: [], rowCount: 0 } : { rows: [{ ...STORED, revision: 7 }], rowCount: 1 };
    };
    try {
      await limits.writeSpendLimits(input);
      throw new Error("expected a conflict");
    } catch (err) {
      expect(err).toBeInstanceOf(limits.SpendLimitsRevisionConflict);
      if (err instanceof limits.SpendLimitsRevisionConflict) expect(err.current.revision).toBe(7);
    } finally {
      executor.query = async (sql: string, params?: unknown[]) => {
        sent.push({ sql, params: params ?? [] });
        return { rows, rowCount };
      };
    }
  });

  it("refuses a negative, too large or non-finite limit before any SQL", async () => {
    for (const bad of [-1, 1_000_001, Number.NaN, Number.POSITIVE_INFINITY]) {
      await expect(limits.writeSpendLimits({ ...input, perTradeUsd: bad })).rejects.toBeInstanceOf(limits.SpendLimitsInvalid);
      await expect(limits.writeSpendLimits({ ...input, dailyUsd: bad })).rejects.toBeInstanceOf(limits.SpendLimitsInvalid);
    }
    await expect(limits.writeSpendLimits({ ...input, expectedRevision: 0 })).rejects.toBeInstanceOf(limits.SpendLimitsInvalid);
    expect(sent).toHaveLength(0);
  });

  it("accepts off (null) and the bounds", async () => {
    rows = [STORED];
    await limits.writeSpendLimits({ ...input, perTradeUsd: null, dailyUsd: 1_000_000 });
    await limits.writeSpendLimits({ ...input, perTradeUsd: 0, dailyUsd: null });
    expect(sent.map((s) => s.params.slice(0, 2))).toEqual([[null, 1_000_000], [0, null]]);
  });

  it("signals a change after the write, never before or on a failure", async () => {
    const heard = vi.fn();
    const off = changes.subscribeSpendChanges(heard);
    rows = [STORED];
    await limits.writeSpendLimits(input);
    expect(heard).toHaveBeenCalledTimes(1);
    await expect(limits.writeSpendLimits({ ...input, perTradeUsd: -1 })).rejects.toThrow();
    expect(heard).toHaveBeenCalledTimes(1);
    off();
    await limits.writeSpendLimits(input);
    expect(heard).toHaveBeenCalledTimes(1);
  });
});

describe("the ledger", () => {
  it("sums reserved-and-unexpired plus committed rows over the rolling 24 hours", async () => {
    rows = [{ used: "320.5" }];
    await expect(limits.usedLast24hUsd()).resolves.toBe(320.5);
    const sql = sent[0]?.sql ?? "";
    expect(sql).toContain("created_at > NOW() - INTERVAL '24 hours'");
    expect(sql).toContain("status = 'committed'");
    expect(sql).toContain("status = 'reserved' AND expires_at > NOW()");
  });

  it("admits under one advisory lock, reads the limits inside it, and signals after the reservation", async () => {
    const heard = vi.fn();
    const off = changes.subscribeSpendChanges(heard);
    rows = [{ id: "00000000-0000-4000-8000-000000000001" }];
    const id = await ledger.withSpendAdmissionLock(async () => ({ ...STORED_ROW }), async (tx) => {
      const read = await tx.readLimits();
      expect(read.perTradeUsd).toBe(100);
      return tx.reserve({ actor: { sessionId: "s-1", missionRunId: null, projectId: null }, toolName: "t", actionKind: "k", usd: 12.5 });
    });
    off();
    expect(id).toBe("00000000-0000-4000-8000-000000000001");
    expect(sent[0]?.sql).toContain("pg_advisory_xact_lock");
    const insert = sent.find((s) => s.sql.includes("INSERT INTO spend_ledger"));
    expect(insert?.params.slice(1)).toEqual(["s-1", null, null, "t", "k", "12.50"]);
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it("releases expired reservations, and settles only a row still reserved", async () => {
    rowCount = 2;
    await ledger.withSpendAdmissionLock(async () => ({ ...STORED_ROW }), (tx) => tx.expireOpenReservations());
    expect(sent.some((s) => s.sql.includes("WHERE status = 'reserved' AND expires_at <= NOW()"))).toBe(true);
    sent.length = 0;
    rowCount = 1;
    await expect(ledger.settleSpendReservation("00000000-0000-4000-8000-000000000001", "committed")).resolves.toBe(true);
    expect(sent[0]?.sql).toContain("AND status = 'reserved'");
    rowCount = 0;
    await expect(ledger.settleSpendReservation("00000000-0000-4000-8000-000000000001", "released")).resolves.toBe(false);
    await expect(ledger.settleSpendReservation("not-a-uuid", "released")).resolves.toBe(false);
  });

  it("refuses a negative or non-finite reservation", async () => {
    const actor = { sessionId: "s-1", missionRunId: null, projectId: null };
    for (const usd of [-1, Number.NaN]) {
      await expect(ledger.withSpendAdmissionLock(async () => ({ ...STORED_ROW }), (tx) =>
        tx.reserve({ actor, toolName: "t", actionKind: "k", usd }))).rejects.toThrow();
    }
  });
});

describe("the change signal", () => {
  it("a throwing listener neither breaks the money path nor silences the next listener", () => {
    const after = vi.fn();
    const offA = changes.subscribeSpendChanges(() => {
      throw new Error("renderer gone");
    });
    const offB = changes.subscribeSpendChanges(after);
    expect(() => changes.notifySpendChanged()).not.toThrow();
    expect(after).toHaveBeenCalledTimes(1);
    offA();
    offB();
  });
});

const STORED_ROW = {
  perTradeUsd: 100,
  dailyUsd: 500,
  paused: false,
  confirmedAt: null,
  revision: 1,
  updatedAt: "2026-12-14T00:00:00.000Z",
};

/**
 * Owner decision 2026-12-14: nothing is made Full access before the person
 * confirmed the limits once. `readSpendConfirmationWith` is the one reading
 * every gated path asks; it never throws, and anything it cannot read is
 * `unreadable`, which every caller refuses (fail closed).
 */
describe("readSpendConfirmationWith", () => {
  it("is confirmed once confirmed_at is set", async () => {
    rows = [{ ...STORED, confirmed_at: new Date("2026-12-14T09:00:00.000Z") }];
    await expect(limits.readSpendConfirmationWith(executor)).resolves.toBe("confirmed");
    expect(sent[0]?.sql).toContain("FROM spend_limits WHERE id = 1");
  });

  it("is unconfirmed while confirmed_at is null", async () => {
    rows = [STORED];
    await expect(limits.readSpendConfirmationWith(executor)).resolves.toBe("unconfirmed");
  });

  it("is unreadable when the row is missing, a stored value is invalid, or the read fails", async () => {
    rows = [];
    await expect(limits.readSpendConfirmationWith(executor)).resolves.toBe("unreadable");
    rows = [{ ...STORED, per_trade_usd: "-5", confirmed_at: new Date() }];
    await expect(limits.readSpendConfirmationWith(executor)).resolves.toBe("unreadable");
    const failing = {
      query: async () => {
        throw new Error("connection reset");
      },
    };
    await expect(limits.readSpendConfirmationWith(failing)).resolves.toBe("unreadable");
  });
});

describe("createSession (engine repo) and the first confirmation", () => {
  async function sessions() {
    return import("@vex-agent/db/repos/sessions.js");
  }

  it("refuses a Full-access session while the limits were never confirmed, and inserts nothing", async () => {
    rows = [STORED];
    const { createSession } = await sessions();
    await expect(createSession("s-full", { permission: "full" })).rejects.toBeInstanceOf(
      limits.SpendConfirmationRequired,
    );
    expect(sent.some((s) => s.sql.includes("INSERT INTO sessions"))).toBe(false);
  });

  it("refuses a Full-access mission session while the limits cannot be read", async () => {
    rows = [];
    const { createSession } = await sessions();
    const refusal = await createSession("s-mission", { mode: "mission", permission: "full" }).then(
      () => null,
      (cause: unknown) => cause,
    );
    expect(refusal).toBeInstanceOf(limits.SpendConfirmationRequired);
    expect(refusal).toMatchObject({ confirmation: "unreadable" });
    expect(sent.some((s) => s.sql.includes("INSERT INTO sessions"))).toBe(false);
  });

  it("creates a Full-access session once the limits were confirmed", async () => {
    rows = [{ ...STORED, confirmed_at: new Date("2026-12-14T09:00:00.000Z") }];
    const { createSession } = await sessions();
    await createSession("s-full", { permission: "full" });
    const insert = sent.find((s) => s.sql.includes("INSERT INTO sessions"));
    expect(insert?.params.slice(0, 3)).toEqual(["s-full", "agent", "full"]);
  });

  it("a Restricted session never reads the limits", async () => {
    const { createSession } = await sessions();
    await createSession("s-restricted");
    expect(sent.some((s) => s.sql.includes("spend_limits"))).toBe(false);
    expect(sent.some((s) => s.sql.includes("INSERT INTO sessions"))).toBe(true);
  });
});
