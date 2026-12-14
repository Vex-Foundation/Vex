/**
 * The spending-limits IPC boundary: what it accepts, what it refuses before
 * anything is read, and that re-auth runs through the real unlock throttle
 * with the vault and the touch behind fakes.
 *
 * The renderer is untrusted here. An unknown field, a non-finite number, a
 * wrong password and a cancelled touch must all leave the limits unwritten.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { createTestWebContents, createMainFrame, createTrustedSender, type TestIpcEvent } from "./test-sender.js";

type Handler = (event: TestIpcEvent, raw: unknown) => Promise<unknown>;
const handlers = vi.hoisted(() => new Map<string, Handler>());

interface Row {
  perTradeUsd: number | null;
  dailyUsd: number | null;
  paused: boolean;
  confirmedAt: string | null;
  revision: number;
  updatedAt: string;
}

const state = vi.hoisted(() => ({
  row: null as Row | null,
  used: 0,
  password: "right password 7",
  touch: "verified" as "verified" | "cancelled" | "failed" | "unavailable",
}));

const mocks = vi.hoisted(() => ({
  ensureEngineDbUrl: vi.fn(),
  writeSpendLimits: vi.fn(),
  verifySecretVaultPassword: vi.fn(),
  reauthenticateWithBiometrics: vi.fn(),
  reauthenticateWithBiometricsEmbedded: vi.fn(),
  cancelBiometricEmbedded: vi.fn(),
  biometricReauthCancelMark: vi.fn(() => 7),
  recordAuditAfterCommit: vi.fn(),
}));
const NATIVE_HANDLE = vi.hoisted(() => Buffer.from([8, 7, 6, 5, 4, 3, 2, 1]));
const windows = vi.hoisted(() => ({ closed: [] as Array<() => void>, present: true }));

vi.mock("electron", () => ({
  ipcMain: {
    handle: (channel: string, handler: Handler) => handlers.set(channel, handler),
    removeHandler: (channel: string) => handlers.delete(channel),
  },
  app: { isPackaged: true },
  BrowserWindow: {
    fromWebContents: () =>
      windows.present
        ? {
            isDestroyed: () => false,
            getNativeWindowHandle: () => NATIVE_HANDLE,
            once: (event: string, listener: () => void) => {
              if (event === "closed") windows.closed.push(listener);
            },
            removeListener: (event: string, listener: () => void) => {
              if (event === "closed") windows.closed = windows.closed.filter((entry) => entry !== listener);
            },
          }
        : null,
  },
}));
vi.mock("../../logger/index.js", () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock("../../database/engine-db-readiness.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../database/engine-db-readiness.js")>()),
  ensureEngineDbUrl: (...args: unknown[]) => mocks.ensureEngineDbUrl(...args),
}));
vi.mock("../../audit-log/record-after-commit.js", () => ({
  recordAuditAfterCommit: (...args: unknown[]) => mocks.recordAuditAfterCommit(...args),
}));
vi.mock("../../secrets/biometric/index.js", () => ({
  reauthenticateWithBiometrics: () => mocks.reauthenticateWithBiometrics(),
  reauthenticateWithBiometricsEmbedded: (place: unknown, mark: unknown) => mocks.reauthenticateWithBiometricsEmbedded(place, mark),
  biometricReauthCancelMark: () => mocks.biometricReauthCancelMark(),
  cancelBiometricEmbedded: (reason: unknown, purpose: unknown) => mocks.cancelBiometricEmbedded(reason, purpose),
}));
vi.mock("@vex-lib/local-secret-vault.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@vex-lib/local-secret-vault.js")>();
  return {
    ...actual,
    verifySecretVaultPassword: (...args: unknown[]) => mocks.verifySecretVaultPassword(...args),
  };
});
vi.mock("@vex-agent/db/repos/spend-limits.js", () => {
  class SpendLimitsRevisionConflict extends Error {
    constructor(readonly current: Row) {
      super("conflict");
    }
  }
  class SpendLimitsInvalid extends Error {}
  return {
    SpendLimitsRevisionConflict,
    SpendLimitsInvalid,
    readSpendLimits: async () => {
      if (state.row === null) throw new Error("missing row");
      return state.row;
    },
    usedLast24hUsd: async () => state.used,
    writeSpendLimits: (...args: unknown[]) => mocks.writeSpendLimits(...args),
  };
});

const { registerSpendLimitsSettingsHandlers } = await import("../settings-spend-limits.js");
const { CH } = await import("@shared/ipc/channels.js");
const { LocalSecretVaultError } = await import("@vex-lib/local-secret-vault.js");
const { resetUnlockThrottle, checkUnlockAllowed } = await import("../../secrets/unlock-throttle.js");
const { openExecutionGate, __resetExecutionGateForTests } = await import("../../lifecycle/execution-gate.js");
const repo = await import("@vex-agent/db/repos/spend-limits.js");

const sender = createTrustedSender({ sender: createTestWebContents() });

interface CallResult {
  readonly ok: boolean;
  readonly data?: Record<string, unknown>;
  readonly error?: {
    readonly code: string;
    readonly message: string;
    readonly retryAfterMs?: number;
    readonly details?: Record<string, unknown>;
  };
}

async function call(channel: string, payload: unknown, event: TestIpcEvent = sender): Promise<CallResult> {
  const handler = handlers.get(channel);
  if (handler === undefined) throw new Error(`Handler not registered: ${channel}`);
  const result: unknown = await handler(event, { requestId: "00000000-0000-4000-8000-000000000193", payload });
  return result as CallResult;
}

function seed(overrides: Partial<Row> = {}): Row {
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

beforeEach(() => {
  vi.clearAllMocks();
  handlers.clear();
  resetUnlockThrottle();
  __resetExecutionGateForTests();
  openExecutionGate();
  state.row = seed();
  state.used = 320;
  state.touch = "verified";
  mocks.ensureEngineDbUrl.mockResolvedValue({ ok: true, data: undefined });
  mocks.verifySecretVaultPassword.mockImplementation(async (password: string) => {
    if (password !== state.password) throw new LocalSecretVaultError("wrong", "invalid_password");
  });
  mocks.reauthenticateWithBiometrics.mockImplementation(async () => state.touch);
  mocks.reauthenticateWithBiometricsEmbedded.mockImplementation(async () => state.touch);
  windows.closed = [];
  windows.present = true;
  mocks.writeSpendLimits.mockImplementation(
    async (input: { perTradeUsd: number | null; dailyUsd: number | null; paused: boolean; confirm: boolean; expectedRevision: number }) => {
      const current = state.row ?? seed();
      if (input.expectedRevision !== current.revision) throw new repo.SpendLimitsRevisionConflict(current);
      state.row = {
        perTradeUsd: input.perTradeUsd,
        dailyUsd: input.dailyUsd,
        paused: input.paused,
        confirmedAt: input.confirm ? "2026-12-14T02:00:00.000Z" : current.confirmedAt,
        revision: current.revision + 1,
        updatedAt: "2026-12-14T02:00:00.000Z",
      };
      return state.row;
    },
  );
  registerSpendLimitsSettingsHandlers();
});

describe("settings.getSpendLimits", () => {
  it("returns the view with the last 24 hours' use", async () => {
    expect(await call(CH.settings.getSpendLimits, {})).toEqual({
      ok: true,
      data: { perTradeUsd: 100, dailyUsd: 500, paused: false, usedLast24hUsd: 320, confirmedAt: null, revision: 1 },
    });
  });

  it("refuses an unknown field", async () => {
    const result = await call(CH.settings.getSpendLimits, { extra: true });
    expect(result.error?.code).toBe("validation.invalid_input");
  });

  it("fails closed when the row cannot be read", async () => {
    state.row = null;
    const result = await call(CH.settings.getSpendLimits, {});
    expect(result).toMatchObject({ ok: false, error: { code: "internal.unexpected" } });
  });

  it("refuses an untrusted sender before anything is read", async () => {
    const untrusted: TestIpcEvent = { ...sender, senderFrame: createMainFrame("https://evil.example/index.html") };
    const result = await call(CH.settings.getSpendLimits, {}, untrusted);
    expect(result.error?.code).toBe("validation.invalid_sender");
    expect(mocks.ensureEngineDbUrl).not.toHaveBeenCalled();
  });
});

describe("settings.updateSpendLimits", () => {
  it("lowers a limit without re-auth and audits it", async () => {
    const result = await call(CH.settings.updateSpendLimits, { perTradeUsd: 50, dailyUsd: 500, expectedRevision: 1 });
    expect(result).toMatchObject({ ok: true, data: { perTradeUsd: 50, revision: 2, usedLast24hUsd: 320 } });
    expect(mocks.verifySecretVaultPassword).not.toHaveBeenCalled();
    expect(mocks.recordAuditAfterCommit).toHaveBeenCalledWith({
      entityType: "spend_limits",
      entityId: "spend_limits",
      action: "changed",
      from: "per trade $100, per day $500",
      to: "per trade $50, per day $500",
      actor: "user",
      details: { reason: "no_reauth" },
    });
  });

  it("refuses a raise without re-auth", async () => {
    const result = await call(CH.settings.updateSpendLimits, { perTradeUsd: 200, dailyUsd: 500, expectedRevision: 1 });
    expect(result.error?.code).toBe("spend.reauth_required");
    expect(mocks.writeSpendLimits).not.toHaveBeenCalled();
  });

  it("raises with the right password, through the unlock throttle, and never echoes it", async () => {
    const result = await call(CH.settings.updateSpendLimits, {
      perTradeUsd: 200,
      dailyUsd: null,
      expectedRevision: 1,
      reauth: { kind: "password", password: state.password },
    });
    expect(result).toMatchObject({ ok: true, data: { perTradeUsd: 200, dailyUsd: null } });
    expect(mocks.verifySecretVaultPassword).toHaveBeenCalledWith(state.password, expect.objectContaining({ filePath: expect.any(String) }));
    expect(JSON.stringify(result)).not.toContain(state.password);
    expect(JSON.stringify(mocks.recordAuditAfterCommit.mock.calls)).not.toContain(state.password);
    expect(mocks.recordAuditAfterCommit.mock.calls[0]?.[0]).toMatchObject({ details: { reason: "reauth_password" } });
  });

  it("a wrong password is refused, arms the unlock throttle, and the next try is throttled", async () => {
    const wrong = await call(CH.settings.updateSpendLimits, {
      perTradeUsd: 200,
      dailyUsd: 500,
      expectedRevision: 1,
      reauth: { kind: "password", password: "nope" },
    });
    expect(wrong.error).toMatchObject({ code: "spend.reauth_failed", details: { reason: "wrong_password" } });
    expect(wrong.error?.retryAfterMs).toBeGreaterThan(0);
    expect(checkUnlockAllowed().allowed).toBe(false);

    mocks.verifySecretVaultPassword.mockClear();
    const throttled = await call(CH.settings.updateSpendLimits, {
      perTradeUsd: 200,
      dailyUsd: 500,
      expectedRevision: 1,
      reauth: { kind: "password", password: state.password },
    });
    expect(throttled.error).toMatchObject({ code: "spend.reauth_failed", details: { reason: "throttled" } });
    expect(mocks.verifySecretVaultPassword).not.toHaveBeenCalled();
    expect(mocks.writeSpendLimits).not.toHaveBeenCalled();
  });

  it("raises with a verified touch", async () => {
    const result = await call(CH.settings.updateSpendLimits, {
      perTradeUsd: 100,
      dailyUsd: 900,
      expectedRevision: 1,
      reauth: { kind: "biometric" },
    });
    expect(result).toMatchObject({ ok: true, data: { dailyUsd: 900 } });
    expect(mocks.reauthenticateWithBiometrics).toHaveBeenCalledTimes(1);
    expect(mocks.recordAuditAfterCommit.mock.calls[0]?.[0]).toMatchObject({ details: { reason: "reauth_biometric" } });
  });

  it.each([
    ["cancelled", "biometric_cancelled"],
    ["unavailable", "biometric_unavailable"],
  ] as const)("a %s touch is refused and writes nothing", async (touch, reason) => {
    state.touch = touch;
    const result = await call(CH.settings.updateSpendLimits, {
      perTradeUsd: null,
      dailyUsd: 500,
      expectedRevision: 1,
      reauth: { kind: "biometric" },
    });
    expect(result.error).toMatchObject({ code: "spend.reauth_failed", details: { reason } });
    expect(mocks.writeSpendLimits).not.toHaveBeenCalled();
  });

  it("a password stops a confirmation's silent touch first, and only that one", async () => {
    await call(CH.settings.updateSpendLimits, {
      perTradeUsd: 200,
      dailyUsd: 500,
      expectedRevision: 1,
      reauth: { kind: "password", password: state.password },
    });
    expect(mocks.cancelBiometricEmbedded.mock.calls).toEqual([["password_reauth", "reauth"]]);
    expect(mocks.cancelBiometricEmbedded.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.verifySecretVaultPassword.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it("a touch with no place keeps the system's sheet", async () => {
    for (const reauth of [{ kind: "biometric" }, { kind: "biometric", place: null }]) {
      state.row = seed();
      expect((await call(CH.settings.updateSpendLimits, { perTradeUsd: 300, dailyUsd: 500, expectedRevision: 1, reauth })).ok).toBe(true);
    }
    expect(mocks.reauthenticateWithBiometrics).toHaveBeenCalledTimes(2);
    expect(mocks.reauthenticateWithBiometricsEmbedded).not.toHaveBeenCalled();
  });

  it("refuses a place that is not exactly a finite rect", async () => {
    for (const place of [
      {},
      { rect: { x: 1, y: 2, width: 0, height: 40 } },
      { rect: { x: "1", y: 2, width: 56, height: 40 } },
      { rect: { x: 1, y: 2, width: 56, height: 40 }, contentView: "0xdead" },
      { rect: { x: 1, y: 2, width: 56, height: 40, window: 3 } },
      { rect: { x: 1, y: Number.POSITIVE_INFINITY, width: 56, height: 40 } },
    ]) {
      const result = await call(CH.settings.updateSpendLimits, {
        perTradeUsd: 300,
        dailyUsd: 500,
        expectedRevision: 1,
        reauth: { kind: "biometric", place },
      });
      expect(result.error?.code).toBe("validation.invalid_input");
    }
    expect(mocks.reauthenticateWithBiometricsEmbedded).not.toHaveBeenCalled();
    expect(mocks.writeSpendLimits).not.toHaveBeenCalled();
  });

  it("a stale revision is a conflict with the current view", async () => {
    state.row = seed({ revision: 3 });
    const result = await call(CH.settings.updateSpendLimits, { perTradeUsd: 50, dailyUsd: 500, expectedRevision: 2 });
    expect(result.error).toMatchObject({ code: "spend.revision_conflict", details: { current: { revision: 3 } } });
  });

  it.each([
    [{ perTradeUsd: -5, dailyUsd: 500 }, "spend.invalid"],
    [{ perTradeUsd: 1.234, dailyUsd: 500 }, "spend.invalid"],
    [{ perTradeUsd: 100, dailyUsd: 1_000_001 }, "spend.invalid"],
    [{ perTradeUsd: "100", dailyUsd: 500 }, "validation.invalid_input"],
    [{ perTradeUsd: Number.NaN, dailyUsd: 500 }, "validation.invalid_input"],
  ])("refuses %o with %s", async (values, code) => {
    const result = await call(CH.settings.updateSpendLimits, { ...values, expectedRevision: 1 });
    expect(result.error?.code).toBe(code);
    expect(mocks.writeSpendLimits).not.toHaveBeenCalled();
  });

  it("refuses an unknown field and a malformed reauth", async () => {
    for (const payload of [
      { perTradeUsd: 50, dailyUsd: 500, expectedRevision: 1, paused: false },
      { perTradeUsd: 50, dailyUsd: 500, expectedRevision: 1, reauth: { kind: "password" } },
      { perTradeUsd: 50, dailyUsd: 500, expectedRevision: 1, reauth: { kind: "biometric", password: "x" } },
    ]) {
      expect((await call(CH.settings.updateSpendLimits, payload)).error?.code).toBe("validation.invalid_input");
    }
  });

  it("is gated at start-up", async () => {
    __resetExecutionGateForTests();
    const result = await call(CH.settings.updateSpendLimits, { perTradeUsd: 50, dailyUsd: 500, expectedRevision: 1 });
    expect(result.error?.code).toBe("services.runtime_starting");
  });
});

describe("settings.setSpendPause", () => {
  it("pauses without re-auth, even while the start-up gate is closed", async () => {
    __resetExecutionGateForTests();
    const result = await call(CH.settings.setSpendPause, { paused: true, expectedRevision: 1 });
    expect(result).toMatchObject({ ok: true, data: { paused: true } });
    expect(mocks.recordAuditAfterCommit.mock.calls[0]?.[0]).toMatchObject({ action: "paused" });
  });

  it("refuses Pause off without re-auth, and while the start-up gate is closed", async () => {
    state.row = seed({ paused: true });
    expect((await call(CH.settings.setSpendPause, { paused: false, expectedRevision: 1 })).error?.code).toBe(
      "spend.reauth_required",
    );
    __resetExecutionGateForTests();
    const gated = await call(CH.settings.setSpendPause, {
      paused: false,
      expectedRevision: 1,
      reauth: { kind: "password", password: state.password },
    });
    expect(gated.error?.code).toBe("services.runtime_starting");
    expect(mocks.verifySecretVaultPassword).not.toHaveBeenCalled();
    expect(mocks.writeSpendLimits).not.toHaveBeenCalled();
  });

  it("resumes with the right password and audits it", async () => {
    state.row = seed({ paused: true });
    const result = await call(CH.settings.setSpendPause, {
      paused: false,
      expectedRevision: 1,
      reauth: { kind: "password", password: state.password },
    });
    expect(result).toMatchObject({ ok: true, data: { paused: false } });
    expect(mocks.recordAuditAfterCommit.mock.calls[0]?.[0]).toMatchObject({
      action: "resumed",
      details: { reason: "reauth_password" },
    });
  });
});

type Listener = (details?: { readonly isMainFrame: boolean; readonly isSameDocument: boolean }) => void;

/** A sender whose page is zoomed, with the events the silent touch listens to. */
function zoomedSender(zoom: number): { event: TestIpcEvent; listeners: Map<string, Listener> } {
  const listeners = new Map<string, Listener>();
  const contents = {
    ...createTestWebContents(),
    getZoomFactor: () => zoom,
    once: (name: string, listener: Listener) => {
      listeners.set(name, listener);
    },
    on: (name: string, listener: Listener) => {
      listeners.set(name, listener);
    },
    removeListener: (name: string) => {
      listeners.delete(name);
    },
  };
  return { event: createTrustedSender({ sender: contents }), listeners };
}

describe("Confirm it's you, silently (the system's glyph over the dialog's cell)", () => {
  const RECT = { x: 900, y: 512, width: 56, height: 40 };

  it.runIf(process.platform === "darwin")(
    "hosts the glyph in the sender's own window at the zoomed cell, and audits the touch as before",
    async () => {
      const { event, listeners } = zoomedSender(1.5);
      const result = await call(
        CH.settings.updateSpendLimits,
        { perTradeUsd: 250, dailyUsd: 500, expectedRevision: 1, reauth: { kind: "biometric", place: { rect: RECT } } },
        event,
      );
      expect(result).toMatchObject({ ok: true, data: { perTradeUsd: 250, revision: 2 } });
      expect(mocks.reauthenticateWithBiometricsEmbedded).toHaveBeenCalledWith(
        { contentView: NATIVE_HANDLE, rect: { x: 1350, y: 768, width: 84, height: 60 } },
        7,
      );
      expect(mocks.reauthenticateWithBiometrics).not.toHaveBeenCalled();
      expect(mocks.recordAuditAfterCommit.mock.calls[0]?.[0]).toMatchObject({ details: { reason: "reauth_biometric" } });
      // Its listeners go with the call.
      expect(windows.closed).toEqual([]);
      expect(listeners.size).toBe(0);
    },
  );

  it.runIf(process.platform === "darwin")(
    "a closed window, a reload or a crashed renderer stops only the confirmation's glyph",
    async () => {
      let finish: (outcome: string) => void = () => undefined;
      mocks.reauthenticateWithBiometricsEmbedded.mockReturnValue(
        new Promise((resolve) => {
          finish = resolve;
        }),
      );
      const { event, listeners } = zoomedSender(1);
      const pending = call(
        CH.settings.updateSpendLimits,
        { perTradeUsd: 250, dailyUsd: 500, expectedRevision: 1, reauth: { kind: "biometric", place: { rect: RECT } } },
        event,
      );
      await vi.waitFor(() => {
        expect(mocks.reauthenticateWithBiometricsEmbedded).toHaveBeenCalledTimes(1);
      });
      listeners.get("did-start-navigation")?.({ isMainFrame: false, isSameDocument: false });
      expect(mocks.cancelBiometricEmbedded).not.toHaveBeenCalled();
      windows.closed.forEach((stop) => stop());
      listeners.get("did-start-navigation")?.({ isMainFrame: true, isSameDocument: false });
      listeners.get("render-process-gone")?.();
      expect(mocks.cancelBiometricEmbedded.mock.calls).toEqual([
        ["window_closed", "reauth"],
        ["page_navigated", "reauth"],
        ["renderer_gone", "reauth"],
      ]);
      finish("cancelled");
      const result = await pending;
      expect(result.error).toMatchObject({ code: "spend.reauth_failed", details: { reason: "biometric_cancelled" } });
      expect(mocks.writeSpendLimits).not.toHaveBeenCalled();
    },
  );

  it("with no window to host the glyph, main is asked with no place (its sheet stands in)", async () => {
    windows.present = false;
    const { event } = zoomedSender(1);
    const result = await call(
      CH.settings.updateSpendLimits,
      { perTradeUsd: 250, dailyUsd: 500, expectedRevision: 1, reauth: { kind: "biometric", place: { rect: RECT } } },
      event,
    );
    expect(result.ok).toBe(true);
    expect(mocks.reauthenticateWithBiometricsEmbedded).toHaveBeenCalledWith(null, 7);
  });

  it.each([
    ["cancelled", "biometric_cancelled"],
    ["failed", "biometric_failed"],
    ["unavailable", "biometric_unavailable"],
  ] as const)("a %s silent touch keeps the same refusal, %s, and writes nothing", async (touch, reason) => {
    state.touch = touch;
    state.row = seed({ paused: true });
    const { event } = zoomedSender(1);
    const result = await call(
      CH.settings.setSpendPause,
      { paused: false, expectedRevision: 1, reauth: { kind: "biometric", place: { rect: RECT } } },
      event,
    );
    expect(result.error).toMatchObject({ code: "spend.reauth_failed", details: { reason } });
    expect(mocks.writeSpendLimits).not.toHaveBeenCalled();
  });

  it("reads the stop mark as the request arrives, before anything is awaited", async () => {
    let mark = 3;
    mocks.biometricReauthCancelMark.mockImplementation(() => mark);
    // The engine database check is the first await: a stop sent during it
    // moves the mark, and the request must still carry the one it arrived with.
    mocks.ensureEngineDbUrl.mockImplementation(async () => {
      mark = 4;
      return { ok: true, data: undefined };
    });
    const { event } = zoomedSender(1);
    for (const [channel, payload] of [
      [CH.settings.updateSpendLimits, { perTradeUsd: 250, dailyUsd: 500, expectedRevision: 1, reauth: { kind: "biometric", place: { rect: RECT } } }],
      [CH.settings.setSpendPause, { paused: false, expectedRevision: 1, reauth: { kind: "biometric", place: { rect: RECT } } }],
    ] as const) {
      mark = 3;
      state.row = seed({ paused: channel === CH.settings.setSpendPause });
      mocks.reauthenticateWithBiometricsEmbedded.mockClear();
      await call(channel, payload, event);
      expect(mocks.reauthenticateWithBiometricsEmbedded.mock.calls[0]?.[1]).toBe(3);
    }
  });

  it("a change that does not widen never asks for the touch", async () => {
    const { event } = zoomedSender(1);
    const result = await call(
      CH.settings.updateSpendLimits,
      { perTradeUsd: 50, dailyUsd: 500, expectedRevision: 1, reauth: { kind: "biometric", place: { rect: RECT } } },
      event,
    );
    expect(result.ok).toBe(true);
    expect(mocks.reauthenticateWithBiometricsEmbedded).not.toHaveBeenCalled();
  });
});
