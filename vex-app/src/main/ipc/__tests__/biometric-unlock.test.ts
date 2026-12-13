/**
 * The vex:biometric:* handlers: strict inputs, outcomes passed through, and
 * no password in any log line or response.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestWebContents, createTrustedSender, type TestIpcEvent } from "./test-sender.js";

type Handler = (event: TestIpcEvent, raw: unknown) => Promise<unknown>;
const handlers = new Map<string, Handler>();
const logLines: string[] = [];

const PASSWORD = "typed vault password SENTINEL-c0de";
const STATUS = {
  offered: true,
  kind: "touch_id",
  availability: "available",
  enabled: true,
  state: "ready",
  notice: null,
} as const;

const mockEnable = vi.fn();
const mockDisable = vi.fn();
const mockStatus = vi.fn();
const mockUnlock = vi.fn();

vi.mock("electron", () => ({
  ipcMain: {
    handle: (channel: string, fn: Handler) => {
      handlers.set(channel, fn);
    },
    removeHandler: (channel: string) => {
      handlers.delete(channel);
    },
  },
  app: { isPackaged: true },
}));

vi.mock("../../secrets/biometric/index.js", () => ({
  getBiometricUnlockStatus: () => mockStatus(),
  enableBiometricUnlock: (password: string) => mockEnable(password),
  disableBiometricUnlock: () => mockDisable(),
  unlockWithBiometrics: () => mockUnlock(),
}));

vi.mock("../../logger/index.js", () => {
  const record = (...args: unknown[]): void => {
    logLines.push(args.map((arg) => (typeof arg === "string" ? arg : JSON.stringify(arg))).join(" "));
  };
  return { log: { info: record, warn: record, error: record, debug: record } };
});

const { registerBiometricUnlockHandlers } = await import("../biometric-unlock.js");
const { CH } = await import("@shared/ipc/channels.js");
const sender = createTrustedSender({ sender: createTestWebContents() });

function handler(channel: string): Handler {
  const fn = handlers.get(channel);
  if (fn === undefined) throw new Error(`no handler for ${channel}`);
  return fn;
}

beforeEach(() => {
  handlers.clear();
  logLines.length = 0;
  mockStatus.mockResolvedValue(STATUS);
  mockEnable.mockResolvedValue({ ok: true, data: { outcome: "enabled", status: STATUS } });
  mockDisable.mockResolvedValue({ ...STATUS, enabled: false, state: "off" });
  mockUnlock.mockResolvedValue({ ok: true, data: { outcome: "unlocked", status: STATUS } });
  registerBiometricUnlockHandlers();
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("vex:biometric handlers", () => {
  it("registers the four channels", () => {
    expect([...handlers.keys()].sort()).toEqual(
      [CH.biometric.disable, CH.biometric.enable, CH.biometric.status, CH.biometric.unlock].sort(),
    );
  });

  it("enable takes exactly a password of the vault's minimum length", async () => {
    for (const payload of [{}, { password: "short" }, { password: PASSWORD, extra: true }]) {
      const result = (await handler(CH.biometric.enable)(sender, { requestId: "bad", payload })) as { ok: boolean };
      expect(result.ok).toBe(false);
    }
    expect(mockEnable).not.toHaveBeenCalled();
    const result = await handler(CH.biometric.enable)(sender, { requestId: "e1", payload: { password: PASSWORD } });
    expect(result).toEqual({ ok: true, data: { outcome: "enabled", status: STATUS } });
    expect(mockEnable).toHaveBeenCalledWith(PASSWORD);
  });

  it("unlock and disable take an empty payload and pass the outcome through", async () => {
    const refused = (await handler(CH.biometric.unlock)(sender, { requestId: "u0", payload: { password: PASSWORD } })) as {
      ok: boolean;
    };
    expect(refused.ok).toBe(false);
    expect(mockUnlock).not.toHaveBeenCalled();
    expect(await handler(CH.biometric.unlock)(sender, { requestId: "u1", payload: {} })).toEqual({
      ok: true,
      data: { outcome: "unlocked", status: STATUS },
    });
    expect(await handler(CH.biometric.disable)(sender, { requestId: "d1", payload: {} })).toEqual({
      ok: true,
      data: { status: { ...STATUS, enabled: false, state: "off" } },
    });
  });

  it("a response that would carry anything beyond the status shape is refused", async () => {
    mockUnlock.mockResolvedValue({ ok: true, data: { outcome: "unlocked", status: STATUS, password: PASSWORD } });
    const result = (await handler(CH.biometric.unlock)(sender, { requestId: "u2", payload: {} })) as { ok: boolean };
    expect(result.ok).toBe(false);
    expect(JSON.stringify(result)).not.toContain("SENTINEL");
  });

  it("logs outcomes and correlation ids, never the password", async () => {
    await handler(CH.biometric.enable)(sender, { requestId: "e2", payload: { password: PASSWORD } });
    mockEnable.mockResolvedValue({
      ok: false,
      error: {
        code: "wallet.password_invalid",
        domain: "wallet",
        message: "Master password is incorrect.",
        retryable: true,
        userActionable: true,
        redacted: true,
        correlationId: "x",
      },
    });
    await handler(CH.biometric.enable)(sender, { requestId: "e3", payload: { password: PASSWORD } });
    await handler(CH.biometric.unlock)(sender, { requestId: "u3", payload: {} });
    expect(logLines.join("\n")).toContain("outcome=enabled");
    expect(logLines.join("\n")).toContain("code=wallet.password_invalid");
    expect(logLines.join("\n")).not.toContain("SENTINEL");
  });
});
