/**
 * The vex:vaultRecovery:* handlers: strict inputs, the code back once and
 * nothing else, no secret in a log line, a recovery that does not count as a
 * typed password for Touch ID, a new password that does, and a held session
 * that locks when its window goes away.
 */

import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTrustedSender, type TestIpcEvent } from "./test-sender.js";

type Handler = (event: TestIpcEvent, raw: unknown) => Promise<unknown>;
const handlers = new Map<string, Handler>();
const logLines: string[] = [];

const PASSWORD = "typed vault password SENTINEL-p4ss";
const NEW_PASSWORD = "new vault password SENTINEL-n3w";
const CODE = "VEXR-ABCDE-FGHJK-MNPQR-STVWX-YZ012-34567";

const mockStatus = vi.fn();
const mockCreate = vi.fn();
const mockRecover = vi.fn();
const mockChangeAfterRecovery = vi.fn();
const mockNoteTyped = vi.fn();
const mockLock = vi.fn();
let held = false;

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

vi.mock("../../secrets/recovery/index.js", () => ({
  getVaultRecoveryStatus: () => mockStatus(),
  createVaultRecoveryCode: (password: string) => mockCreate(password),
  recoverVaultWithCode: (code: string) => mockRecover(code),
}));

vi.mock("../../secrets/password-change.js", () => ({
  changeMasterPasswordAfterRecovery: (newPassword: string, correlationId: string) =>
    mockChangeAfterRecovery(newPassword, correlationId),
}));

vi.mock("../../secrets/biometric/index.js", () => ({
  noteTypedPasswordUnlock: (password: string) => mockNoteTyped(password),
}));

vi.mock("../../secrets/session.js", () => ({
  isRecoveryHoldActive: () => held,
  lockSecretSession: () => {
    held = false;
    return mockLock();
  },
}));

vi.mock("../../logger/index.js", () => {
  const record = (...args: unknown[]): void => {
    logLines.push(args.map((arg) => (typeof arg === "string" ? arg : JSON.stringify(arg))).join(" "));
  };
  return { log: { info: record, warn: record, error: record, debug: record } };
});

const { registerVaultRecoveryHandlers, __resetVaultRecoveryIpcForTests } = await import("../vault-recovery.js");
const { CH } = await import("@shared/ipc/channels.js");
const gate = await import("../../lifecycle/execution-gate.js");

class FakeWebContents extends EventEmitter {
  destroyed = false;
  readonly send = vi.fn();
  isDestroyed(): boolean {
    return this.destroyed;
  }
}

let contents = new FakeWebContents();
let sender = createTrustedSender({ sender: contents });

function handler(channel: string): Handler {
  const fn = handlers.get(channel);
  if (fn === undefined) throw new Error(`no handler for ${channel}`);
  return fn;
}

function refused(code: string, message: string): unknown {
  return {
    ok: false,
    error: { code, domain: "wallet", message, retryable: true, userActionable: true, redacted: true, correlationId: "x" },
  };
}

beforeEach(() => {
  handlers.clear();
  logLines.length = 0;
  held = false;
  contents = new FakeWebContents();
  sender = createTrustedSender({ sender: contents });
  __resetVaultRecoveryIpcForTests();
  gate.__resetExecutionGateForTests();
  gate.openExecutionGate();
  mockStatus.mockResolvedValue({ configured: true, lapsed: false });
  mockCreate.mockResolvedValue({ ok: true, data: { code: CODE } });
  mockRecover.mockImplementation(() => {
    held = true;
    return Promise.resolve({ ok: true, data: { mustSetNewPassword: true } });
  });
  mockChangeAfterRecovery.mockImplementation(() => {
    held = false;
    return Promise.resolve({ ok: true, data: { changed: true } });
  });
  mockNoteTyped.mockResolvedValue(undefined);
  mockLock.mockResolvedValue(undefined);
  registerVaultRecoveryHandlers();
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("vex:vaultRecovery handlers", () => {
  it("registers the four channels", () => {
    expect([...handlers.keys()].sort()).toEqual(
      [CH.vaultRecovery.create, CH.vaultRecovery.recover, CH.vaultRecovery.setNewPassword, CH.vaultRecovery.status].sort(),
    );
  });

  it("status answers whether a code is set up, and nothing more", async () => {
    expect(await handler(CH.vaultRecovery.status)(sender, { requestId: "s1", payload: {} })).toEqual({
      ok: true,
      data: { configured: true, lapsed: false },
    });
    mockStatus.mockResolvedValue({ configured: true, lapsed: false, publicKey: "AAAA" });
    const extra = (await handler(CH.vaultRecovery.status)(sender, { requestId: "s2", payload: {} })) as { ok: boolean };
    expect(extra.ok).toBe(false);
  });

  it("create takes exactly the master password and returns only a well-formed code", async () => {
    for (const payload of [{}, { password: "short" }, { password: PASSWORD, extra: true }]) {
      const result = (await handler(CH.vaultRecovery.create)(sender, { requestId: "bad", payload })) as { ok: boolean };
      expect(result.ok).toBe(false);
    }
    expect(mockCreate).not.toHaveBeenCalled();
    expect(await handler(CH.vaultRecovery.create)(sender, { requestId: "c1", payload: { password: PASSWORD } })).toEqual({
      ok: true,
      data: { code: CODE },
    });
    expect(mockCreate).toHaveBeenCalledWith(PASSWORD);
    // Anything beyond the code, or a code of another shape, never reaches the renderer.
    for (const data of [{ code: CODE, password: PASSWORD }, { code: "abandon ability able" }]) {
      mockCreate.mockResolvedValue({ ok: true, data });
      const result = (await handler(CH.vaultRecovery.create)(sender, { requestId: "c2", payload: { password: PASSWORD } })) as {
        ok: boolean;
      };
      expect(result.ok).toBe(false);
      expect(JSON.stringify(result)).not.toContain("SENTINEL");
    }
  });

  it("recover takes a code and answers only that a new password is due; it never notes a typed password", async () => {
    for (const payload of [{}, { code: "" }, { code: "x".repeat(201) }, { code: CODE, password: PASSWORD }]) {
      const result = (await handler(CH.vaultRecovery.recover)(sender, { requestId: "bad", payload })) as { ok: boolean };
      expect(result.ok).toBe(false);
    }
    expect(mockRecover).not.toHaveBeenCalled();
    expect(await handler(CH.vaultRecovery.recover)(sender, { requestId: "r1", payload: { code: CODE } })).toEqual({
      ok: true,
      data: { mustSetNewPassword: true },
    });
    expect(mockRecover).toHaveBeenCalledWith(CODE);
    // Touch ID's once-per-launch rule is not met by a recovery.
    expect(mockNoteTyped).not.toHaveBeenCalled();
    mockRecover.mockResolvedValue({ ok: true, data: { mustSetNewPassword: true, password: PASSWORD } });
    const leaking = (await handler(CH.vaultRecovery.recover)(sender, { requestId: "r2", payload: { code: CODE } })) as {
      ok: boolean;
    };
    expect(leaking.ok).toBe(false);
    expect(JSON.stringify(leaking)).not.toContain("SENTINEL");
  });

  it("setNewPassword takes the creation floor, and the new password then counts as typed for Touch ID", async () => {
    for (const payload of [{}, { newPassword: "short-pw" }, { newPassword: NEW_PASSWORD, confirm: NEW_PASSWORD }]) {
      const result = (await handler(CH.vaultRecovery.setNewPassword)(sender, { requestId: "bad", payload })) as {
        ok: boolean;
      };
      expect(result.ok).toBe(false);
      expect(JSON.stringify(result)).not.toContain("SENTINEL");
    }
    expect(mockChangeAfterRecovery).not.toHaveBeenCalled();
    mockChangeAfterRecovery.mockResolvedValueOnce(
      refused("permissions.denied", "Vex was not opened with a recovery code. Use Change password in Settings instead."),
    );
    const notHeld = (await handler(CH.vaultRecovery.setNewPassword)(sender, {
      requestId: "n0",
      payload: { newPassword: NEW_PASSWORD },
    })) as { ok: boolean };
    expect(notHeld.ok).toBe(false);
    expect(mockNoteTyped).not.toHaveBeenCalled();
    expect(
      await handler(CH.vaultRecovery.setNewPassword)(sender, { requestId: "n1", payload: { newPassword: NEW_PASSWORD } }),
    ).toEqual({ ok: true, data: { changed: true } });
    expect(mockChangeAfterRecovery).toHaveBeenCalledWith(NEW_PASSWORD, "n1");
    expect(mockNoteTyped).toHaveBeenCalledWith(NEW_PASSWORD);
  });

  it("setNewPassword waits for the runtime like Change password", async () => {
    gate.__resetExecutionGateForTests();
    const result = (await handler(CH.vaultRecovery.setNewPassword)(sender, {
      requestId: "g1",
      payload: { newPassword: NEW_PASSWORD },
    })) as { ok: false; error: { code: string } };
    expect(result.ok).toBe(false);
    expect(result.error.code).toBe("services.runtime_starting");
    expect(mockChangeAfterRecovery).not.toHaveBeenCalled();
  });

  it("a held session locks if its window reloads, crashes or closes before the new password is set", async () => {
    for (const leave of [
      () => contents.emit("did-start-navigation", { isMainFrame: true, isSameDocument: false }),
      () => contents.emit("render-process-gone", {}, { reason: "crashed" }),
      () => contents.emit("destroyed"),
    ]) {
      mockLock.mockClear();
      await handler(CH.vaultRecovery.recover)(sender, { requestId: "w1", payload: { code: CODE } });
      // An in-page navigation or a subframe is not leaving.
      contents.emit("did-start-navigation", { isMainFrame: true, isSameDocument: true });
      contents.emit("did-start-navigation", { isMainFrame: false, isSameDocument: false });
      expect(mockLock).not.toHaveBeenCalled();
      leave();
      expect(mockLock).toHaveBeenCalledTimes(1);
      expect(held).toBe(false);
    }
  });

  it("once the new password is set, leaving the window locks nothing", async () => {
    await handler(CH.vaultRecovery.recover)(sender, { requestId: "w2", payload: { code: CODE } });
    await handler(CH.vaultRecovery.setNewPassword)(sender, { requestId: "w3", payload: { newPassword: NEW_PASSWORD } });
    contents.emit("did-start-navigation", { isMainFrame: true, isSameDocument: false });
    contents.emit("destroyed");
    expect(mockLock).not.toHaveBeenCalled();
    expect(contents.listenerCount("did-start-navigation")).toBe(0);
  });

  it("logs outcomes and correlation ids, never a password or a code", async () => {
    await handler(CH.vaultRecovery.create)(sender, { requestId: "l1", payload: { password: PASSWORD } });
    mockRecover.mockResolvedValue(refused("wallet.password_invalid", "That recovery code is not right. Check it and try again."));
    await handler(CH.vaultRecovery.recover)(sender, { requestId: "l2", payload: { code: CODE } });
    await handler(CH.vaultRecovery.setNewPassword)(sender, { requestId: "l3", payload: { newPassword: NEW_PASSWORD } });
    const text = logLines.join("\n");
    expect(text).toContain("code=wallet.password_invalid");
    expect(text).toContain("correlationId=l3");
    expect(text).not.toContain("SENTINEL");
    expect(text).not.toContain(CODE);
  });
});
