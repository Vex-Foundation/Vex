/**
 * UnlockScreen with a vault recovery code: "I forgot my password" opens "Use
 * your recovery code" when a code is set up and the reset panel when not; a
 * typo or a seed phrase is caught before main is asked; a wrong code and the
 * throttle read like the password's; a code that opens the vault leads to
 * "Choose a new master password", which cannot be dismissed, and only a new
 * password set there takes the unlock's own success path. Neither the code
 * nor any password is left in the DOM.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Result, VexError } from "@shared/ipc/result.js";
import type { SecretsLockResult, SecretsUnlockResult } from "@shared/schemas/secrets.js";
import type {
  VaultRecoveryRecoverInput,
  VaultRecoveryRecoverResult,
  VaultRecoverySetNewPasswordInput,
  VaultRecoverySetNewPasswordResult,
  VaultRecoveryStatus,
} from "@shared/schemas/vault-recovery.js";
import { recoveryCodeFromData } from "@shared/vault-recovery-code.js";
import type { PasswordStrengthState } from "../../wizard/steps/keystore/useMasterPasswordStrength.js";

const CODE = recoveryCodeFromData("7F3KQ2M9XDHC4PZW8NABR6TJE1");
const NEW = "a brand new master password SENTINEL";

const mockUnlock = vi.fn<(input: { password: string }) => Promise<Result<SecretsUnlockResult>>>();
const mockLock = vi.fn<() => Promise<Result<SecretsLockResult>>>();
const mockReset = vi.fn();
const mockStatus = vi.fn<() => Promise<Result<VaultRecoveryStatus>>>();
const mockRecover = vi.fn<(input: VaultRecoveryRecoverInput) => Promise<Result<VaultRecoveryRecoverResult>>>();
const mockSetNew =
  vi.fn<(input: VaultRecoverySetNewPasswordInput) => Promise<Result<VaultRecoverySetNewPasswordResult>>>();
const mockBeginUnlockCurtain = vi.fn();
const strength = vi.fn<(password: string) => PasswordStrengthState>();

vi.mock("../../../stores/uiStore.js", () => ({
  useUiStore: (
    selector: (s: { unlockReturnView: "appShell"; setCurrentView: () => void; beginUnlockCurtain: () => void; vexOpenChat: boolean }) => unknown,
  ) =>
    selector({
      unlockReturnView: "appShell",
      setCurrentView: () => undefined,
      beginUnlockCurtain: mockBeginUnlockCurtain,
      vexOpenChat: true,
    }),
}));

vi.mock("../../wizard/steps/keystore/useMasterPasswordStrength.js", () => ({
  useMasterPasswordStrength: (password: string) => strength(password),
  MIN_ACCEPTABLE_SCORE: 3,
}));

const { UnlockScreen } = await import("../UnlockScreen.js");
const { getStageVex, resetStageVex, stageVexEnd } = await import("../../../components/onboarding/stage-vex.js");

function refusal<T>(code: VexError["code"], message: string, extra: Partial<VexError> = {}): Result<T> {
  return {
    ok: false,
    error: {
      code,
      domain: "wallet",
      message,
      retryable: true,
      userActionable: true,
      redacted: true,
      correlationId: "c",
      ...extra,
    },
  };
}

function installBridge(): void {
  Object.defineProperty(window, "vex", {
    configurable: true,
    value: {
      secrets: { unlock: mockUnlock, lock: mockLock, resetToFreshVault: mockReset },
      support: { openLogsFolder: vi.fn() },
      vaultRecovery: { status: mockStatus, recover: mockRecover, setNewPassword: mockSetNew },
    },
  });
}

async function renderLock(configured: boolean): Promise<ReturnType<typeof render>> {
  mockStatus.mockResolvedValue({ ok: true, data: { configured, lapsed: false } });
  const view = render(<UnlockScreen />);
  await waitFor(() => {
    expect(mockStatus).toHaveBeenCalled();
  });
  if (configured) await screen.findByRole("button", { name: /^I forgot my password→?$/ });
  return view;
}

function codeField(): HTMLInputElement {
  return screen.getByLabelText<HTMLInputElement>("Recovery code");
}

async function openRecovery(): Promise<void> {
  fireEvent.click(screen.getByRole("button", { name: /^I forgot my password/ }));
  await screen.findByRole("heading", { name: "Use your recovery code" });
}

async function enterCode(code: string): Promise<void> {
  fireEvent.input(codeField(), { target: { value: code } });
  fireEvent.click(screen.getByRole("button", { name: /Open vault/ }));
}

beforeEach(() => {
  for (const fn of [mockUnlock, mockLock, mockReset, mockStatus, mockRecover, mockSetNew, mockBeginUnlockCurtain, strength]) {
    fn.mockReset();
  }
  strength.mockImplementation((password) => ({
    ready: true,
    score: password.length === 0 ? 0 : 4,
    label: "strong",
    warning: null,
    suggestions: [],
    meetsMinimumScore: password.length > 0,
  }));
  mockRecover.mockResolvedValue({ ok: true, data: { mustSetNewPassword: true } });
  mockSetNew.mockResolvedValue({ ok: true, data: { changed: true } });
  mockLock.mockResolvedValue({ ok: true, data: { locked: true } });
  installBridge();
  stageVexEnd();
});

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, "vex");
  resetStageVex();
});

describe("UnlockScreen with a recovery code", () => {
  it("without a code, I forgot my password still leads to the new-vault panel", async () => {
    await renderLock(false);
    fireEvent.click(screen.getByRole("button", { name: /I forgot my password - set up a new vault/ }));
    await screen.findByText(/Set up a new vault\?/);
    expect(screen.queryByRole("heading", { name: "Use your recovery code" })).toBeNull();
  });

  it("with a code, I forgot my password opens Use your recovery code in the form's place; Back returns", async () => {
    const view = await renderLock(true);
    await openRecovery();
    expect(view.container.querySelector("[data-vex-unlock-recovery='code']")).not.toBeNull();
    // The password form stays mounted, hidden, so Back returns to it as it was.
    expect(screen.getByLabelText("Master password").closest("section")?.hidden).toBe(true);
    expect(screen.getByRole("button", { name: /Open vault/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    await waitFor(() => {
      expect(screen.getByLabelText("Master password").closest("section")?.hidden).toBe(false);
    });
    expect(screen.queryByRole("heading", { name: "Use your recovery code" })).toBeNull();
  });

  it("I don't have my code leads to the existing new-vault panel", async () => {
    await renderLock(true);
    await openRecovery();
    fireEvent.click(screen.getByRole("button", { name: /I don't have my code - set up a new vault/ }));
    await screen.findByText(/Set up a new vault\?/);
    expect(screen.queryByRole("heading", { name: "Use your recovery code" })).toBeNull();
  });

  it("a typo or a seed phrase is caught before main is asked", async () => {
    await renderLock(true);
    await openRecovery();
    await enterCode(CODE.replace("7F3KQ", "7F3KR"));
    await screen.findByText("This code has a typo. Check each group against the code you wrote down.");
    await enterCode("abandon ability able about above absent absorb abstract absurd abuse access accident");
    await screen.findByText(/That looks like a wallet seed phrase\. Never type a seed phrase here\./);
    expect(mockRecover).not.toHaveBeenCalled();
  });

  it("a wrong code says main's sentence; the throttle counts down and holds the key", async () => {
    await renderLock(true);
    await openRecovery();
    mockRecover.mockResolvedValueOnce(
      refusal("wallet.password_invalid", "That recovery code is not right. Check it and try again."),
    );
    await enterCode(CODE);
    await screen.findByText("That recovery code is not right. Check it and try again.");
    expect(codeField().getAttribute("aria-invalid")).toBe("true");
    mockRecover.mockResolvedValueOnce(
      refusal("secrets.unlock_throttled", "Too many tries. Wait a moment.", { retryAfterMs: 30_000 }),
    );
    await enterCode(CODE);
    await waitFor(() => {
      expect(document.querySelector("[data-vex-unlock-throttle='active']")).not.toBeNull();
    });
    expect(screen.getByRole("button", { name: /Open vault/ })).toHaveProperty("disabled", true);
    expect(mockRecover).toHaveBeenCalledWith({ code: CODE });
  });

  it("a code that opens the vault leads to Choose a new master password, which cannot be dismissed", async () => {
    const view = await renderLock(true);
    await openRecovery();
    await enterCode(CODE);
    await screen.findByRole("heading", { name: "Choose a new master password" });
    expect(view.container.querySelector("[data-vex-unlock-recovery='new-password']")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Back" })).toBeNull();
    expect(screen.queryByRole("button", { name: /I forgot my password/ })).toBeNull();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    expect(screen.getByRole("heading", { name: "Choose a new master password" })).toBeTruthy();
    // Opening the vault with a code is not yet the unlock's success path.
    expect(mockBeginUnlockCurtain).not.toHaveBeenCalled();
    expect(view.container.innerHTML).not.toContain(CODE);
  });

  it("sets the new password with only the new password, then takes the unlock's own success path", async () => {
    const view = await renderLock(true);
    await openRecovery();
    await enterCode(CODE);
    await screen.findByRole("heading", { name: "Choose a new master password" });
    const set = screen.getByRole("button", { name: /Set new password/ });
    expect(set).toHaveProperty("disabled", true);
    fireEvent.input(screen.getByLabelText("New password"), { target: { value: NEW } });
    fireEvent.input(screen.getByLabelText("Confirm new password"), { target: { value: `${NEW}x` } });
    await waitFor(() => {
      expect(set).toHaveProperty("disabled", true);
    });
    fireEvent.input(screen.getByLabelText("Confirm new password"), { target: { value: NEW } });
    await waitFor(() => {
      expect(set).toHaveProperty("disabled", false);
    });
    fireEvent.click(set);
    await waitFor(() => {
      expect(mockBeginUnlockCurtain).toHaveBeenCalledTimes(1);
    });
    expect(mockSetNew).toHaveBeenCalledWith({ newPassword: NEW });
    expect(mockUnlock).not.toHaveBeenCalled();
    expect(getStageVex().unlocked).toBe(true);
    expect(view.container.innerHTML).not.toContain("SENTINEL");
  });

  it("a refusal it cannot get past offers the way back to the lock screen, locking Vex first", async () => {
    mockSetNew.mockResolvedValueOnce(
      refusal("permissions.denied", "Vex was not opened with a recovery code.", { retryable: false }),
    );
    await renderLock(true);
    await openRecovery();
    await enterCode(CODE);
    await screen.findByRole("heading", { name: "Choose a new master password" });
    fireEvent.input(screen.getByLabelText("New password"), { target: { value: NEW } });
    fireEvent.input(screen.getByLabelText("Confirm new password"), { target: { value: NEW } });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Set new password/ })).toHaveProperty("disabled", false);
    });
    fireEvent.click(screen.getByRole("button", { name: /Set new password/ }));
    await screen.findByText("Vex was not opened with a recovery code.");
    fireEvent.click(screen.getByRole("button", { name: /Back to the lock screen/ }));
    await waitFor(() => {
      expect(screen.getByLabelText("Master password").closest("section")?.hidden).toBe(false);
    });
    expect(mockLock).toHaveBeenCalledTimes(1);
    expect(mockBeginUnlockCurtain).not.toHaveBeenCalled();
  });
});
