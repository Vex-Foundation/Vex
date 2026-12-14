/**
 * The spending-limits change, end to end with a fake repo and a fake re-auth:
 * values, revision, widening, re-auth, compare-and-set write and audit, in
 * that order. Every refusal writes nothing and audits nothing.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Result, VexError } from "@shared/ipc/result.js";
import type { SpendLimitsView, SpendReauth } from "@shared/schemas/spend-limits.js";
import type { AuditEvent } from "@vex-agent/db/repos/audit-events.js";
import type { SpendLimitsRow, WriteSpendLimitsInput } from "@vex-agent/db/repos/spend-limits.js";
import type { SpendReauthOutcome } from "../reauth.js";
import { readSpendLimitsView, setSpendPause, updateSpendLimits, type SpendLimitsServiceDeps } from "../service.js";

const ID = "00000000-0000-4000-8000-000000000193";
const PASSWORD: SpendReauth = { kind: "password", password: "right password 1" };
const TOUCH: SpendReauth = { kind: "biometric" };

class Conflict extends Error {
  constructor(readonly current: SpendLimitsRow) {
    super("conflict");
  }
}
class Invalid extends Error {}

let row: SpendLimitsRow;
let writes: WriteSpendLimitsInput[];
let audits: AuditEvent[];
let reauths: SpendReauth[];
let reauthOutcome: SpendReauthOutcome;
let gateOpen: boolean;
let raceWith: SpendLimitsRow | null;

function seeded(overrides: Partial<SpendLimitsRow> = {}): SpendLimitsRow {
  return {
    perTradeUsd: 100,
    dailyUsd: 500,
    paused: false,
    confirmedAt: null,
    revision: 1,
    updatedAt: "2026-12-14T00:00:00.000Z",
    ...overrides,
  };
}

function deps(): SpendLimitsServiceDeps {
  return {
    readRow: async () => row,
    writeRow: async (input) => {
      writes.push(input);
      if (raceWith !== null) throw new Conflict(raceWith);
      if (input.expectedRevision !== row.revision) throw new Conflict(row);
      row = {
        perTradeUsd: input.perTradeUsd,
        dailyUsd: input.dailyUsd,
        paused: input.paused,
        confirmedAt: input.confirm && row.confirmedAt === null ? "2026-12-14T01:00:00.000Z" : row.confirmedAt,
        revision: row.revision + 1,
        updatedAt: "2026-12-14T01:00:00.000Z",
      };
      return row;
    },
    usedLast24hUsd: async () => 320,
    conflictOf: (cause) => (cause instanceof Conflict ? cause.current : null),
    isInvalid: (cause) => cause instanceof Invalid,
    reauth: async (reauth) => {
      reauths.push(reauth);
      return reauthOutcome;
    },
    audit: (event) => audits.push(event),
    isExecutionGateOpen: () => gateOpen,
    executionGateRefusal: (correlationId): VexError => ({
      code: "services.runtime_starting",
      domain: "settings",
      message: "starting",
      retryable: true,
      userActionable: true,
      redacted: true,
      correlationId,
    }),
    biometricName: () => "Touch ID",
  };
}

function errorOf(result: Result<SpendLimitsView>): VexError {
  if (result.ok) throw new Error("expected a refusal, got a view");
  return result.error;
}

function viewOf(result: Result<SpendLimitsView>): SpendLimitsView {
  if (!result.ok) throw new Error(`expected a view, got ${result.error.code}`);
  return result.data;
}

beforeEach(() => {
  row = seeded();
  writes = [];
  audits = [];
  reauths = [];
  reauthOutcome = { ok: true, method: "password" };
  gateOpen = true;
  raceWith = null;
});

describe("reading", () => {
  it("returns the stored limits with the last 24 hours' use", async () => {
    expect(viewOf(await readSpendLimitsView(deps()))).toEqual({
      perTradeUsd: 100,
      dailyUsd: 500,
      paused: false,
      usedLast24hUsd: 320,
      confirmedAt: null,
      revision: 1,
    });
  });
});

describe("narrowing changes need no re-auth", () => {
  it.each([
    ["lowering the per-trade limit", { perTradeUsd: 50, dailyUsd: 500 }],
    ["lowering the daily limit", { perTradeUsd: 100, dailyUsd: 0 }],
    ["keeping both", { perTradeUsd: 100, dailyUsd: 500 }],
  ])("%s", async (_name, values) => {
    const result = await updateSpendLimits({ ...values, expectedRevision: 1 }, deps(), ID);
    expect(viewOf(result)).toMatchObject(values);
    expect(reauths).toEqual([]);
  });

  it("turning a limit on from off", async () => {
    row = seeded({ dailyUsd: null });
    const result = await updateSpendLimits({ perTradeUsd: 100, dailyUsd: 300, expectedRevision: 1 }, deps(), ID);
    expect(viewOf(result).dailyUsd).toBe(300);
    expect(reauths).toEqual([]);
  });

  it("does not use a re-auth it was given but does not need", async () => {
    await updateSpendLimits({ perTradeUsd: 50, dailyUsd: 500, expectedRevision: 1, reauth: TOUCH }, deps(), ID);
    expect(reauths).toEqual([]);
    expect(audits[0]?.details).toEqual({ reason: "no_reauth" });
  });

  it("Pause all on, even while the start-up gate is closed", async () => {
    gateOpen = false;
    const result = await setSpendPause({ paused: true, expectedRevision: 1 }, deps(), ID);
    expect(viewOf(result).paused).toBe(true);
    expect(reauths).toEqual([]);
    expect(writes).toEqual([{ perTradeUsd: 100, dailyUsd: 500, paused: true, confirm: false, expectedRevision: 1 }]);
    expect(audits).toEqual([
      { entityType: "spend_limits", entityId: "spend_limits", action: "paused", actor: "user", details: { reason: "no_reauth" } },
    ]);
  });
});

describe("widening changes need re-auth", () => {
  const widening: ReadonlyArray<[string, () => Promise<Result<SpendLimitsView>>]> = [
    ["raising the per-trade limit", () => updateSpendLimits({ perTradeUsd: 101, dailyUsd: 500, expectedRevision: 1 }, deps(), ID)],
    ["raising the daily limit", () => updateSpendLimits({ perTradeUsd: 100, dailyUsd: 900, expectedRevision: 1 }, deps(), ID)],
    ["turning the per-trade limit off", () => updateSpendLimits({ perTradeUsd: null, dailyUsd: 500, expectedRevision: 1 }, deps(), ID)],
    ["turning the daily limit off", () => updateSpendLimits({ perTradeUsd: 100, dailyUsd: null, expectedRevision: 1 }, deps(), ID)],
    [
      "Pause all off",
      () => {
        row = seeded({ paused: true });
        return setSpendPause({ paused: false, expectedRevision: 1 }, deps(), ID);
      },
    ],
  ];

  it.each(widening)("%s without re-auth is refused with spend.reauth_required, nothing written", async (_name, run) => {
    const error = errorOf(await run());
    expect(error).toMatchObject({ code: "spend.reauth_required", domain: "settings", correlationId: ID, userActionable: true });
    expect(error.message).toContain("Touch ID");
    expect(writes).toEqual([]);
    expect(audits).toEqual([]);
  });

  it("raising a limit with a verified password writes and audits the re-auth", async () => {
    const result = await updateSpendLimits(
      { perTradeUsd: 250, dailyUsd: null, expectedRevision: 1, reauth: PASSWORD },
      deps(),
      ID,
    );
    expect(viewOf(result)).toMatchObject({ perTradeUsd: 250, dailyUsd: null, revision: 2, usedLast24hUsd: 320 });
    expect(reauths).toEqual([PASSWORD]);
    expect(audits).toEqual([
      {
        entityType: "spend_limits",
        entityId: "spend_limits",
        action: "changed",
        from: "per trade $100, per day $500",
        to: "per trade $250, per day off",
        actor: "user",
        details: { reason: "reauth_password" },
      },
    ]);
    expect(JSON.stringify(audits)).not.toContain("right password 1");
  });

  it("Pause all off with a verified touch", async () => {
    row = seeded({ paused: true });
    reauthOutcome = { ok: true, method: "biometric" };
    const result = await setSpendPause({ paused: false, expectedRevision: 1, reauth: TOUCH }, deps(), ID);
    expect(viewOf(result).paused).toBe(false);
    expect(audits[0]).toMatchObject({ action: "resumed", details: { reason: "reauth_biometric" } });
  });

  it.each([
    [{ ok: false, reason: "wrong_password", retryAfterMs: 2_000 }, "wrong_password"],
    [{ ok: false, reason: "throttled", retryAfterMs: 30_000 }, "throttled"],
    [{ ok: false, reason: "biometric_cancelled" }, "biometric_cancelled"],
    [{ ok: false, reason: "biometric_unavailable" }, "biometric_unavailable"],
  ] as const)("a failed re-auth is spend.reauth_failed (%o), nothing written", async (outcome, reason) => {
    reauthOutcome = outcome;
    const error = errorOf(
      await updateSpendLimits({ perTradeUsd: 1_000, dailyUsd: 500, expectedRevision: 1, reauth: PASSWORD }, deps(), ID),
    );
    expect(error).toMatchObject({ code: "spend.reauth_failed", retryable: true, details: { reason } });
    expect(error.retryAfterMs).toBe("retryAfterMs" in outcome ? outcome.retryAfterMs : undefined);
    expect(writes).toEqual([]);
    expect(audits).toEqual([]);
  });

  it("Pause all off waits for the start-up gate, before any re-auth", async () => {
    row = seeded({ paused: true });
    gateOpen = false;
    const error = errorOf(await setSpendPause({ paused: false, expectedRevision: 1, reauth: PASSWORD }, deps(), ID));
    expect(error.code).toBe("services.runtime_starting");
    expect(reauths).toEqual([]);
    expect(writes).toEqual([]);
  });
});

describe("compare-and-set", () => {
  it("a stale revision is a conflict carrying the current view, before any re-auth", async () => {
    row = seeded({ revision: 4, perTradeUsd: 40 });
    const error = errorOf(
      await updateSpendLimits({ perTradeUsd: 900, dailyUsd: 500, expectedRevision: 3, reauth: PASSWORD }, deps(), ID),
    );
    expect(error).toMatchObject({
      code: "spend.revision_conflict",
      details: {
        current: { perTradeUsd: 40, dailyUsd: 500, paused: false, usedLast24hUsd: 320, confirmedAt: null, revision: 4 },
      },
    });
    expect(reauths).toEqual([]);
    expect(writes).toEqual([]);
  });

  it("a change that lands during the touch is a conflict, never an overwrite", async () => {
    raceWith = seeded({ revision: 2, perTradeUsd: 10 });
    const error = errorOf(
      await updateSpendLimits({ perTradeUsd: 900, dailyUsd: 500, expectedRevision: 1, reauth: PASSWORD }, deps(), ID),
    );
    expect(error).toMatchObject({ code: "spend.revision_conflict", details: { current: { revision: 2, perTradeUsd: 10 } } });
    expect(audits).toEqual([]);
  });

  it("the pause write keeps the stored limits and the revision it read", async () => {
    await setSpendPause({ paused: true, expectedRevision: 1 }, deps(), ID);
    expect(writes[0]).toEqual({ perTradeUsd: 100, dailyUsd: 500, paused: true, confirm: false, expectedRevision: 1 });
  });

  it("the limits write keeps the stored pause", async () => {
    row = seeded({ paused: true });
    await updateSpendLimits({ perTradeUsd: 50, dailyUsd: 500, expectedRevision: 1 }, deps(), ID);
    expect(writes[0]?.paused).toBe(true);
  });
});

describe("validation", () => {
  it.each([
    [{ perTradeUsd: -1, dailyUsd: 500 }, "perTradeUsd"],
    [{ perTradeUsd: 100, dailyUsd: 1_000_000.01 }, "dailyUsd"],
    [{ perTradeUsd: 1.005, dailyUsd: 500 }, "perTradeUsd"],
    [{ perTradeUsd: Number.POSITIVE_INFINITY, dailyUsd: 500 }, "perTradeUsd"],
  ])("%o is spend.invalid on %s, before anything is read", async (values, field) => {
    const readRow = vi.fn(async () => row);
    const error = errorOf(await updateSpendLimits({ ...values, expectedRevision: 1, reauth: PASSWORD }, { ...deps(), readRow }, ID));
    expect(error).toMatchObject({ code: "spend.invalid", details: { field } });
    expect(readRow).not.toHaveBeenCalled();
    expect(reauths).toEqual([]);
  });

  it("the repo's own refusal maps to spend.invalid", async () => {
    const error = errorOf(
      await updateSpendLimits({ perTradeUsd: 50, dailyUsd: 500, expectedRevision: 1 }, {
        ...deps(),
        writeRow: async () => {
          throw new Invalid("out of range");
        },
      }, ID),
    );
    expect(error.code).toBe("spend.invalid");
  });

  it("anything else the repo throws is not swallowed", async () => {
    await expect(
      updateSpendLimits({ perTradeUsd: 50, dailyUsd: 500, expectedRevision: 1 }, {
        ...deps(),
        writeRow: async () => {
          throw new Error("connection reset");
        },
      }, ID),
    ).rejects.toThrow("connection reset");
    expect(audits).toEqual([]);
  });
});

describe("confirmation", () => {
  it("confirm: true sets confirmedAt and audits an acceptance when nothing else moved", async () => {
    const result = await updateSpendLimits({ perTradeUsd: 100, dailyUsd: 500, expectedRevision: 1, confirm: true }, deps(), ID);
    expect(viewOf(result).confirmedAt).toBe("2026-12-14T01:00:00.000Z");
    expect(writes[0]?.confirm).toBe(true);
    expect(audits).toEqual([
      {
        entityType: "spend_limits",
        entityId: "spend_limits",
        action: "accepted",
        actor: "user",
        details: { value: "per trade $100, per day $500", reason: "no_reauth" },
      },
    ]);
  });

  it("confirming a raise still needs re-auth", async () => {
    const error = errorOf(await updateSpendLimits({ perTradeUsd: 500, dailyUsd: 500, expectedRevision: 1, confirm: true }, deps(), ID));
    expect(error.code).toBe("spend.reauth_required");
  });

  it("without confirm, the write does not confirm", async () => {
    await updateSpendLimits({ perTradeUsd: 50, dailyUsd: 500, expectedRevision: 1 }, deps(), ID);
    expect(writes[0]?.confirm).toBe(false);
  });
});
