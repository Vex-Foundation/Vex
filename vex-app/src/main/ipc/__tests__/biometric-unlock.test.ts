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
const mockUnlockEmbedded = vi.fn();
const mockMoveEmbedded = vi.fn();
const mockCancelEmbedded = vi.fn();
const NATIVE_HANDLE = Buffer.from([1, 2, 3, 4, 5, 6, 7, 8]);
let senderWindow: { closed: Array<() => void> } | null = null;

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
  BrowserWindow: {
    fromWebContents: () =>
      senderWindow === null
        ? null
        : {
            isDestroyed: () => false,
            getNativeWindowHandle: () => NATIVE_HANDLE,
            once: (event: string, listener: () => void) => {
              if (event === "closed") senderWindow?.closed.push(listener);
            },
            removeListener: (event: string, listener: () => void) => {
              if (event === "closed" && senderWindow !== null) {
                senderWindow.closed = senderWindow.closed.filter((entry) => entry !== listener);
              }
            },
          },
  },
}));

vi.mock("../../secrets/biometric/index.js", () => ({
  getBiometricUnlockStatus: () => mockStatus(),
  enableBiometricUnlock: (password: string) => mockEnable(password),
  disableBiometricUnlock: () => mockDisable(),
  unlockWithBiometrics: () => mockUnlock(),
  unlockWithBiometricsEmbedded: (place: unknown) => mockUnlockEmbedded(place),
  moveBiometricEmbedded: (rect: unknown, purpose: unknown) => mockMoveEmbedded(rect, purpose),
  cancelBiometricEmbedded: (reason: unknown, purpose: unknown) => mockCancelEmbedded(reason, purpose),
}));

vi.mock("../../logger/index.js", () => {
  const record = (...args: unknown[]): void => {
    logLines.push(args.map((arg) => (typeof arg === "string" ? arg : JSON.stringify(arg))).join(" "));
  };
  return { log: { info: record, warn: record, error: record, debug: record } };
});

const { cssRectToPoints, registerBiometricUnlockHandlers } = await import("../biometric-unlock.js");
const { CH } = await import("@shared/ipc/channels.js");
const sender = createTrustedSender({ sender: createTestWebContents() });

type Listener = (details?: { readonly isMainFrame: boolean; readonly isSameDocument: boolean }) => void;

/** A sender whose page is zoomed, with the events the embedded handler listens to. */
function zoomedSender(zoom: number): { event: ReturnType<typeof createTrustedSender>; listeners: Map<string, Listener> } {
  const listeners = new Map<string, Listener>();
  const contents = {
    ...createTestWebContents(),
    getZoomFactor: () => zoom,
    once: (event: string, listener: Listener) => {
      listeners.set(event, listener);
    },
    on: (event: string, listener: Listener) => {
      listeners.set(event, listener);
    },
    removeListener: (event: string) => {
      listeners.delete(event);
    },
  };
  return { event: createTrustedSender({ sender: contents }), listeners };
}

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
  mockUnlockEmbedded.mockResolvedValue({ ok: true, data: { outcome: "unlocked", status: STATUS } });
  senderWindow = { closed: [] };
  registerBiometricUnlockHandlers();
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("vex:biometric handlers", () => {
  it("registers the seven channels", () => {
    expect([...handlers.keys()].sort()).toEqual(
      [
        CH.biometric.cancelEmbedded,
        CH.biometric.disable,
        CH.biometric.enable,
        CH.biometric.moveEmbedded,
        CH.biometric.status,
        CH.biometric.unlock,
        CH.biometric.unlockEmbedded,
      ].sort(),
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

describe("the silent Touch ID handlers", () => {
  const RECT = { x: 640, y: 300, width: 56, height: 56 };

  it("scales the page's CSS pixels by its zoom", () => {
    expect(cssRectToPoints(RECT, 1.25)).toEqual({ x: 800, y: 375, width: 70, height: 70 });
    expect(cssRectToPoints(RECT, 0)).toEqual(RECT);
    expect(cssRectToPoints(RECT, Number.NaN)).toEqual(RECT);
  });

  it.runIf(process.platform === "darwin")(
    "unlockEmbedded hosts the glyph in the sender's own window at the zoomed rect, and stops it if the window closes",
    async () => {
      let finish: (value: unknown) => void = () => undefined;
      mockUnlockEmbedded.mockReturnValue(
        new Promise((resolve) => {
          finish = resolve;
        }),
      );
      const { event, listeners } = zoomedSender(2);
      const pending = handler(CH.biometric.unlockEmbedded)(event, { requestId: "ue1", payload: { rect: RECT } });
      await vi.waitFor(() => {
        expect(mockUnlockEmbedded).toHaveBeenCalledTimes(1);
      });
      expect(mockUnlockEmbedded).toHaveBeenCalledWith({
        contentView: NATIVE_HANDLE,
        rect: { x: 1280, y: 600, width: 112, height: 112 },
      });
      // A subframe or an in-page navigation leaves it listening.
      listeners.get("did-start-navigation")?.({ isMainFrame: false, isSameDocument: false });
      listeners.get("did-start-navigation")?.({ isMainFrame: true, isSameDocument: true });
      expect(mockCancelEmbedded).not.toHaveBeenCalled();
      // The window closing, the page itself navigating (a reload) or the
      // renderer going stops it, each saying so.
      senderWindow?.closed.forEach((stop) => stop());
      listeners.get("did-start-navigation")?.({ isMainFrame: true, isSameDocument: false });
      listeners.get("render-process-gone")?.();
      // Only the lock screen's own glyph: never a confirmation's.
      expect(mockCancelEmbedded.mock.calls).toEqual([
        ["window_closed", "unlock"],
        ["page_navigated", "unlock"],
        ["renderer_gone", "unlock"],
      ]);
      finish({ ok: true, data: { outcome: "cancelled", status: STATUS } });
      expect(await pending).toEqual({ ok: true, data: { outcome: "cancelled", status: STATUS } });
      // Its listeners go with it.
      expect(senderWindow?.closed).toEqual([]);
      expect(listeners.size).toBe(0);
    },
  );

  it("unlockEmbedded takes exactly a rect and never echoes more than the outcome", async () => {
    const { event } = zoomedSender(1);
    for (const payload of [{}, { rect: { ...RECT, width: 0 } }, { rect: RECT, password: PASSWORD }, { rect: { ...RECT, x: "1" } }]) {
      const refused = (await handler(CH.biometric.unlockEmbedded)(event, { requestId: "bad", payload })) as { ok: boolean };
      expect(refused.ok).toBe(false);
    }
    expect(mockUnlockEmbedded).not.toHaveBeenCalled();
    mockUnlockEmbedded.mockResolvedValue({ ok: true, data: { outcome: "unlocked", status: STATUS, password: PASSWORD } });
    const result = (await handler(CH.biometric.unlockEmbedded)(event, { requestId: "ue2", payload: { rect: RECT } })) as {
      ok: boolean;
    };
    expect(result.ok).toBe(false);
    expect(JSON.stringify(result)).not.toContain("SENTINEL");
  });

  it("answers sheet with no window to host the glyph", async () => {
    senderWindow = null;
    mockUnlockEmbedded.mockResolvedValue({ ok: true, data: { outcome: "sheet", status: STATUS } });
    const { event } = zoomedSender(1);
    expect(await handler(CH.biometric.unlockEmbedded)(event, { requestId: "ue3", payload: { rect: RECT } })).toEqual({
      ok: true,
      data: { outcome: "sheet", status: STATUS },
    });
    expect(mockUnlockEmbedded).toHaveBeenCalledWith(null);
  });

  it("moveEmbedded scales by the sender's zoom; cancelEmbedded stops it; both answer nothing else", async () => {
    const { event } = zoomedSender(1.5);
    expect(await handler(CH.biometric.moveEmbedded)(event, { requestId: "m1", payload: { rect: RECT } })).toEqual({
      ok: true,
      data: {},
    });
    expect(mockMoveEmbedded).toHaveBeenCalledWith({ x: 960, y: 450, width: 84, height: 84 }, undefined);
    expect(await handler(CH.biometric.cancelEmbedded)(event, { requestId: "c1", payload: {} })).toEqual({ ok: true, data: {} });
    expect(mockCancelEmbedded.mock.calls).toEqual([["renderer", undefined]]);
    const refused = (await handler(CH.biometric.cancelEmbedded)(event, { requestId: "c2", payload: { now: true } })) as {
      ok: boolean;
    };
    expect(refused.ok).toBe(false);
  });

  it("a move or a cancel may name whose glyph it is for, and nothing else", async () => {
    const { event } = zoomedSender(1);
    await handler(CH.biometric.moveEmbedded)(event, { requestId: "m2", payload: { rect: RECT, purpose: "reauth" } });
    expect(mockMoveEmbedded).toHaveBeenCalledWith(RECT, "reauth");
    await handler(CH.biometric.cancelEmbedded)(event, { requestId: "c3", payload: { purpose: "reauth" } });
    await handler(CH.biometric.cancelEmbedded)(event, { requestId: "c4", payload: { purpose: "unlock" } });
    expect(mockCancelEmbedded.mock.calls).toEqual([
      ["renderer", "reauth"],
      ["renderer", "unlock"],
    ]);
    for (const payload of [{ purpose: "sign" }, { purpose: "reauth", now: true }]) {
      const refused = (await handler(CH.biometric.cancelEmbedded)(event, { requestId: "c5", payload })) as { ok: boolean };
      expect(refused.ok).toBe(false);
    }
    expect(mockCancelEmbedded).toHaveBeenCalledTimes(2);
  });
});
