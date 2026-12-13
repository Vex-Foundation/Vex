/**
 * Tests for the vex.secrets.* IPC handlers.
 *
 * Mocks the secrets/session + throttle modules so we exercise the handler
 * glue (envelope, gate, error mapping) without scrypt or filesystem IO.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createTestWebContents,
  createTrustedSender,
  type TestIpcEvent,
} from "./test-sender.js";

import { trackInFlightSigning } from "@vex-agent/engine/core/in-flight-signing.js";

type Handler = (
  event: TestIpcEvent,
  raw: unknown,
) => Promise<unknown>;

const handlers = new Map<string, Handler>();

const mockGetSecretSessionStatus = vi.fn();
const mockLockSecretSession = vi.fn();
const mockUnlockSecretSession = vi.fn();
const mockCheckUnlockAllowed = vi.fn();
const mockRecordUnlockFailure = vi.fn();
const mockRecordUnlockSuccess = vi.fn();
const mockShowMessageBox = vi.fn();
const mockWriteVaultResetJournal = vi.fn();
const mockRelaunch = vi.fn();
const mockQuit = vi.fn();
const mockNoteTypedPasswordUnlock = vi.fn();
const mockCancelBiometricEmbedded = vi.fn();
const mockClearBiometricSecret = vi.fn();
const mockClearVaultRecovery = vi.fn();

vi.mock("electron", () => ({
  ipcMain: {
    handle: (channel: string, fn: Handler) => {
      handlers.set(channel, fn);
    },
    removeHandler: (channel: string) => {
      handlers.delete(channel);
    },
  },
  app: { isPackaged: true, relaunch: mockRelaunch, quit: mockQuit },
  BrowserWindow: { getFocusedWindow: vi.fn(() => null) },
  dialog: { showMessageBox: (...args: unknown[]) => mockShowMessageBox(...args) },
}));

vi.mock("../../secrets/vault-reset-journal.js", () => ({
  writeVaultResetJournal: (value: unknown) => mockWriteVaultResetJournal(value),
}));

vi.mock("../../secrets/session.js", () => ({
  getSecretSessionStatus: () => mockGetSecretSessionStatus(),
  lockSecretSession: () => mockLockSecretSession(),
  unlockSecretSession: (password: string) => mockUnlockSecretSession(password),
}));

const mockChangeMasterPassword = vi.fn();
vi.mock("../../secrets/password-change.js", () => ({
  changeMasterPassword: (input: unknown, correlationId: string) => mockChangeMasterPassword(input, correlationId),
}));

vi.mock("../../secrets/biometric/index.js", () => ({
  noteTypedPasswordUnlock: (password: string) => mockNoteTypedPasswordUnlock(password),
  cancelBiometricEmbedded: (reason: unknown) => mockCancelBiometricEmbedded(reason),
  clearBiometricSecret: () => mockClearBiometricSecret(),
}));

vi.mock("../../secrets/recovery/index.js", () => ({
  clearVaultRecovery: () => mockClearVaultRecovery(),
}));

vi.mock("../../secrets/unlock-throttle.js", () => ({
  checkUnlockAllowed: () => mockCheckUnlockAllowed(),
  recordUnlockFailure: () => mockRecordUnlockFailure(),
  recordUnlockSuccess: () => mockRecordUnlockSuccess(),
}));

vi.mock("../../logger/index.js", () => ({
  log: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  },
}));

const { registerSecretsHandlers, __resetFreshVaultFlightForTests } = await import("../secrets.js");
const { CH } = await import("@shared/ipc/channels.js");

const trustedSender = createTrustedSender({ sender: createTestWebContents() });

beforeEach(() => {
  handlers.clear();
  mockGetSecretSessionStatus.mockReset();
  mockLockSecretSession.mockReset();
  mockUnlockSecretSession.mockReset();
  mockCheckUnlockAllowed.mockReset();
  mockRecordUnlockFailure.mockReset();
  mockRecordUnlockSuccess.mockReset();
  mockShowMessageBox.mockReset();
  mockWriteVaultResetJournal.mockReset();
  mockRelaunch.mockReset();
  mockQuit.mockReset();
  mockLockSecretSession.mockResolvedValue(undefined);
  mockWriteVaultResetJournal.mockResolvedValue(undefined);
  mockNoteTypedPasswordUnlock.mockReset();
  mockNoteTypedPasswordUnlock.mockResolvedValue(undefined);
  mockCancelBiometricEmbedded.mockReset();
  mockClearBiometricSecret.mockReset();
  mockClearBiometricSecret.mockResolvedValue(undefined);
  mockClearVaultRecovery.mockReset();
  mockClearVaultRecovery.mockResolvedValue(undefined);
  __resetFreshVaultFlightForTests();
});

describe("vex.secrets.resetToFreshVault handler", () => {
  it("requires strict confirm:true input", async () => {
    registerSecretsHandlers();
    const fn = handlers.get(CH.secrets.resetToFreshVault)!;
    for (const payload of [{}, { confirm: false }, { confirm: true, path: "/tmp/x" }]) {
      const result = await fn(trustedSender, { requestId: "bad", payload }) as { ok: boolean };
      expect(result.ok).toBe(false);
    }
    expect(mockShowMessageBox).not.toHaveBeenCalled();
  });

  it("refuses while the secret session is unlocked", async () => {
    mockGetSecretSessionStatus.mockReturnValue({ vaultConfigured: true, unlocked: true });
    registerSecretsHandlers();
    const result = await handlers.get(CH.secrets.resetToFreshVault)!(trustedSender, {
      requestId: "locked-gate",
      payload: { confirm: true },
    }) as { ok: false; error: { code: string } };
    expect(result.error.code).toBe("permissions.denied");
    expect(mockShowMessageBox).not.toHaveBeenCalled();
  });

  it("requires native acknowledgement and includes every abandonment/durability warning", async () => {
    mockGetSecretSessionStatus.mockReturnValue({ vaultConfigured: true, unlocked: false });
    mockShowMessageBox.mockResolvedValue({ response: 1 });
    registerSecretsHandlers();
    const result = await handlers.get(CH.secrets.resetToFreshVault)!(trustedSender, {
      requestId: "cancel",
      payload: { confirm: true },
    }) as { ok: false };
    expect(result.ok).toBe(false);
    // Options are the LAST argument: `showMessageBox(options)` when no window
    // is focused, `showMessageBox(window, options)` otherwise.
    const options = mockShowMessageBox.mock.calls[0]!.at(-1) as { detail: string; defaultId: number; cancelId: number };
    expect(options.detail).toContain("in-progress or persisted mission work");
    expect(options.detail).toContain("pending approvals will simply remain unanswered");
    expect(options.detail).toContain("kept until you delete them from that backup folder");
    expect(options.detail).toContain("encrypted with the forgotten password");
    expect(options.defaultId).toBe(1);
    expect(options.cancelId).toBe(1);
    expect(mockWriteVaultResetJournal).not.toHaveBeenCalled();

    mockShowMessageBox.mockResolvedValue({ response: 0 });
    mockWriteVaultResetJournal.mockRejectedValueOnce(
      new Error("journal unavailable"),
    );
    const retry = await handlers.get(CH.secrets.resetToFreshVault)!(trustedSender, {
      requestId: "retry-after-cancel",
      payload: { confirm: true },
    }) as { ok: boolean };
    expect(retry.ok).toBe(false);
    expect(mockShowMessageBox).toHaveBeenCalledTimes(2);
  });

  it("single-flights journal/relaunch and resolves the response before relaunch", async () => {
    mockGetSecretSessionStatus.mockReturnValue({ vaultConfigured: true, unlocked: false });
    mockShowMessageBox.mockResolvedValue({ response: 0 });
    registerSecretsHandlers();
    const fn = handlers.get(CH.secrets.resetToFreshVault)!;
    const [first, second] = await Promise.all([
      fn(trustedSender, { requestId: "one", payload: { confirm: true } }),
      fn(trustedSender, { requestId: "two", payload: { confirm: true } }),
    ]);
    expect(first).toEqual({ ok: true, data: { scheduled: true } });
    expect(second).toEqual({ ok: true, data: { scheduled: true } });
    expect(mockShowMessageBox).toHaveBeenCalledTimes(1);
    expect(mockLockSecretSession).toHaveBeenCalledTimes(1);
    // A new vault: Touch ID / Windows Hello forgets the old password first.
    expect(mockClearBiometricSecret).toHaveBeenCalledTimes(1);
    expect(mockClearBiometricSecret.mock.invocationCallOrder[0]).toBeLessThan(
      mockWriteVaultResetJournal.mock.invocationCallOrder[0] ?? 0,
    );
    // The recovery code's record goes with the old vault, before the journal too.
    expect(mockClearVaultRecovery).toHaveBeenCalledTimes(1);
    expect(mockClearVaultRecovery.mock.invocationCallOrder[0]).toBeLessThan(
      mockWriteVaultResetJournal.mock.invocationCallOrder[0] ?? 0,
    );
    expect(mockWriteVaultResetJournal).toHaveBeenCalledTimes(1);
    expect(mockRelaunch).not.toHaveBeenCalled();
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(mockRelaunch).toHaveBeenCalledTimes(1);
    expect(mockQuit).toHaveBeenCalledTimes(1);
  });
});

afterEach(() => {
  handlers.clear();
  vi.clearAllMocks();
});

describe("vex.secrets.status handler", () => {
  it("returns the status snapshot from the session module", async () => {
    mockGetSecretSessionStatus.mockReturnValue({
      vaultConfigured: true,
      unlocked: false,
    });
    registerSecretsHandlers();

    const fn = handlers.get(CH.secrets.status)!;
    const result = (await fn(trustedSender, {
      requestId: "r1",
      payload: {},
    })) as { ok: boolean; data?: { vaultConfigured: boolean; unlocked: boolean } };
    expect(result.ok).toBe(true);
    expect(result.data).toEqual({ vaultConfigured: true, unlocked: false });
  });
});

describe("vex.secrets.lock handler", () => {
  it("refuses an admitted transaction with a bounded retryable message", async () => {
    registerSecretsHandlers();
    const handler = handlers.get(CH.secrets.lock);
    if (handler === undefined) throw new Error("lock handler missing");
    let finish: () => void = () => undefined;
    const transaction = trackInFlightSigning("mutating_tool", () => new Promise<void>((resolve) => { finish = resolve; }));
    try {
      expect(await handler(trustedSender, { requestId: "busy-lock", payload: {} })).toMatchObject({
        ok: false,
        error: { code: "secrets.lock_busy", retryable: true, redacted: true },
      });
      expect(mockLockSecretSession).not.toHaveBeenCalled();
    } finally {
      finish();
      await transaction;
    }
  });

  it("invokes lockSecretSession and returns {locked:true}", async () => {
    registerSecretsHandlers();
    const fn = handlers.get(CH.secrets.lock)!;
    const result = (await fn(trustedSender, {
      requestId: "r-lock",
      payload: {},
    })) as { ok: boolean; data?: { locked: boolean } };
    expect(result.ok).toBe(true);
    expect(result.data).toEqual({ locked: true });
    expect(mockLockSecretSession).toHaveBeenCalledTimes(1);
  });
});

describe("vex.secrets.unlock handler - throttle gate", () => {
  it("returns secrets.unlock_throttled when gate denies the attempt", async () => {
    mockCheckUnlockAllowed.mockReturnValue({
      allowed: false,
      retryAfterMs: 4_000,
    });
    registerSecretsHandlers();

    const fn = handlers.get(CH.secrets.unlock)!;
    const result = (await fn(trustedSender, {
      requestId: "throttled-1",
      payload: { password: "anypassword123" },
    })) as {
      ok: false;
      error: {
        code: string;
        retryAfterMs?: number;
        message: string;
        correlationId?: string;
        retryable: boolean;
        domain: string;
      };
    };
    expect(result.ok).toBe(false);
    expect(result.error.code).toBe("secrets.unlock_throttled");
    expect(result.error.retryAfterMs).toBe(4_000);
    expect(result.error.domain).toBe("wallet");
    expect(result.error.retryable).toBe(true);
    expect(result.error.correlationId).toBe("throttled-1");
    // session.unlock must NOT be invoked while the gate is closed.
    expect(mockUnlockSecretSession).not.toHaveBeenCalled();
    expect(mockRecordUnlockFailure).not.toHaveBeenCalled();
  });

  it("formats retryAfterMs to seconds in the message (under 60s)", async () => {
    mockCheckUnlockAllowed.mockReturnValue({
      allowed: false,
      retryAfterMs: 8_000,
    });
    registerSecretsHandlers();

    const fn = handlers.get(CH.secrets.unlock)!;
    const result = (await fn(trustedSender, {
      requestId: "r",
      payload: { password: "anypassword123" },
    })) as { ok: false; error: { message: string } };
    expect(result.error.message).toContain("8s");
  });

  it("formats retryAfterMs to minutes for >=60s lockout", async () => {
    mockCheckUnlockAllowed.mockReturnValue({
      allowed: false,
      retryAfterMs: 300_000,
    });
    registerSecretsHandlers();

    const fn = handlers.get(CH.secrets.unlock)!;
    const result = (await fn(trustedSender, {
      requestId: "r",
      payload: { password: "anypassword123" },
    })) as { ok: false; error: { message: string } };
    expect(result.error.message).toMatch(/\d+m/);
  });
});

describe("vex.secrets.unlock handler - session interaction", () => {
  it("on success: records success + does NOT record failure", async () => {
    mockCheckUnlockAllowed.mockReturnValue({ allowed: true });
    mockUnlockSecretSession.mockReturnValue({
      ok: true,
      data: { unlocked: true },
    });
    registerSecretsHandlers();

    const fn = handlers.get(CH.secrets.unlock)!;
    const result = (await fn(trustedSender, {
      requestId: "ok-1",
      payload: { password: "correct-password" },
    })) as { ok: boolean };
    expect(result.ok).toBe(true);
    expect(mockRecordUnlockSuccess).toHaveBeenCalledTimes(1);
    expect(mockRecordUnlockFailure).not.toHaveBeenCalled();
    // The typed password meets the restart policy and arms the next touch.
    expect(mockNoteTypedPasswordUnlock).toHaveBeenCalledWith("correct-password");
  });

  it("stops a silent Touch ID that is listening before the password unlock runs", async () => {
    const order: string[] = [];
    mockCheckUnlockAllowed.mockReturnValue({ allowed: true });
    mockCancelBiometricEmbedded.mockImplementation((reason: unknown) => {
      order.push(`cancel touch by=${String(reason)}`);
    });
    mockUnlockSecretSession.mockImplementation(() => {
      order.push("unlock with password");
      return { ok: true, data: { unlocked: true } };
    });
    registerSecretsHandlers();
    const fn = handlers.get(CH.secrets.unlock);
    if (fn === undefined) throw new Error("no unlock handler");
    await fn(trustedSender, { requestId: "silent-1", payload: { password: "correct-password" } });
    expect(order).toEqual(["cancel touch by=password_unlock", "unlock with password"]);
  });

  it("on wrong-password failure: records failure + propagates error", async () => {
    mockCheckUnlockAllowed.mockReturnValue({ allowed: true });
    mockUnlockSecretSession.mockReturnValue({
      ok: false,
      error: {
        code: "wallet.password_invalid",
        domain: "wallet",
        message: "Master password is incorrect.",
        retryable: true,
        userActionable: true,
        redacted: true,
      },
    });
    registerSecretsHandlers();

    const fn = handlers.get(CH.secrets.unlock)!;
    const result = (await fn(trustedSender, {
      requestId: "wp-1",
      payload: { password: "wrong-password" },
    })) as { ok: false; error: { code: string } };
    expect(result.ok).toBe(false);
    expect(result.error.code).toBe("wallet.password_invalid");
    expect(mockRecordUnlockFailure).toHaveBeenCalledTimes(1);
    expect(mockRecordUnlockSuccess).not.toHaveBeenCalled();
    expect(mockNoteTypedPasswordUnlock).not.toHaveBeenCalled();
  });

  it("on non-password failure (IO/corrupt): does NOT bump throttle counter", async () => {
    mockCheckUnlockAllowed.mockReturnValue({ allowed: true });
    mockUnlockSecretSession.mockReturnValue({
      ok: false,
      error: {
        code: "onboarding.env_persist_failed",
        domain: "onboarding",
        message: "Could not access the encrypted secret vault.",
        retryable: true,
        userActionable: true,
        redacted: true,
      },
    });
    registerSecretsHandlers();

    const fn = handlers.get(CH.secrets.unlock)!;
    const result = (await fn(trustedSender, {
      requestId: "io-1",
      payload: { password: "anypassword123" },
    })) as { ok: false; error: { code: string } };
    expect(result.ok).toBe(false);
    expect(result.error.code).toBe("onboarding.env_persist_failed");
    expect(mockRecordUnlockFailure).not.toHaveBeenCalled();
    expect(mockRecordUnlockSuccess).not.toHaveBeenCalled();
  });

  it("on missing-vault failure: does NOT bump throttle counter", async () => {
    mockCheckUnlockAllowed.mockReturnValue({ allowed: true });
    mockUnlockSecretSession.mockReturnValue({
      ok: false,
      error: {
        code: "wallet.vault_not_configured",
        domain: "wallet",
        message: "Master password is not configured. Complete setup first.",
        retryable: false,
        userActionable: true,
        redacted: true,
      },
    });
    registerSecretsHandlers();

    const fn = handlers.get(CH.secrets.unlock)!;
    const result = (await fn(trustedSender, {
      requestId: "missing-1",
      payload: { password: "anypassword123" },
    })) as { ok: false; error: { code: string } };
    expect(result.ok).toBe(false);
    expect(result.error.code).toBe("wallet.vault_not_configured");
    expect(mockRecordUnlockFailure).not.toHaveBeenCalled();
    expect(mockRecordUnlockSuccess).not.toHaveBeenCalled();
  });
});

describe("vex.secrets.changePassword handler", () => {
  function invoke(payload: unknown): Promise<unknown> {
    const fn = handlers.get(CH.secrets.changePassword);
    if (fn === undefined) throw new Error("changePassword handler is not registered");
    return fn(trustedSender, { requestId: "11111111-1111-4111-8111-111111111111", payload });
  }

  beforeEach(async () => {
    mockChangeMasterPassword.mockReset();
    // The channel waits for the runtime like the signers it excludes.
    const gate = await import("../../lifecycle/execution-gate.js");
    gate.__resetExecutionGateForTests();
    gate.openExecutionGate();
    registerSecretsHandlers();
  });

  it("passes a valid request to the change and returns only that it happened", async () => {
    mockChangeMasterPassword.mockResolvedValue({ ok: true, data: { changed: true } });
    const result = await invoke({ currentPassword: "current-test-pass", newPassword: "next-test-passphrase" });
    expect(result).toEqual({ ok: true, data: { changed: true } });
    expect(mockChangeMasterPassword).toHaveBeenCalledWith(
      { currentPassword: "current-test-pass", newPassword: "next-test-passphrase" },
      "11111111-1111-4111-8111-111111111111",
    );
  });

  it("refuses extra fields, a short new password and a missing field before anything runs, echoing no value", async () => {
    for (const payload of [
      { currentPassword: "current-test-pass", newPassword: "next-test-passphrase", confirm: "next-test-passphrase" },
      { currentPassword: "current-test-pass", newPassword: "short" },
      { newPassword: "next-test-passphrase" },
    ]) {
      const result = await invoke(payload);
      expect(result).toMatchObject({ ok: false, error: { code: "validation.invalid_input" } });
      const text = JSON.stringify(result);
      expect(text).not.toContain("current-test-pass");
      expect(text).not.toContain("next-test-passphrase");
    }
    expect(mockChangeMasterPassword).not.toHaveBeenCalled();
  });

  it("an output that is more than the result code is refused, never forwarded", async () => {
    mockChangeMasterPassword.mockResolvedValue({ ok: true, data: { changed: true, password: "next-test-passphrase" } });
    const result = await invoke({ currentPassword: "current-test-pass", newPassword: "next-test-passphrase" });
    expect(result).toMatchObject({ ok: false, error: { code: "internal.contract_violation" } });
    expect(JSON.stringify(result)).not.toContain("next-test-passphrase");
  });
});
