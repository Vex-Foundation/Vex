/**
 * UnlockScreen with Unlock with Touch ID / Windows Hello, in every state main
 * can describe: off or not offered (the screen as it was), ready (the touch
 * key leads and the password stays), the restart policy's note, the pauses,
 * a changed finger set, a cancelled touch, a touch that unlocks (the typed
 * password's own success path), and a bridge that cannot answer. Nothing
 * secret ever reaches the DOM.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import type { Result } from "@shared/ipc/result.js";
import type { BiometricUnlockResult, BiometricUnlockStatus } from "@shared/schemas/biometric-unlock.js";
import type { SecretsUnlockResult } from "@shared/schemas/secrets.js";

const SENTINEL = "vex-sentinel-TOUCH-ID-PASSWORD-0xBEEF";

const mockUnlock = vi.fn<(input: { password: string }) => Promise<Result<SecretsUnlockResult>>>();
const mockStatus = vi.fn<() => Promise<Result<BiometricUnlockStatus>>>();
const mockTouch = vi.fn<() => Promise<Result<BiometricUnlockResult>>>();
const mockBeginUnlockCurtain = vi.fn();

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

const { UnlockScreen } = await import("../UnlockScreen.js");
const { getStageVex, resetStageVex, stageVexEnd } = await import("../../../components/onboarding/stage-vex.js");

const OFF: BiometricUnlockStatus = {
  offered: true,
  kind: "touch_id",
  availability: "available",
  enabled: false,
  state: "off",
  notice: null,
};
const READY: BiometricUnlockStatus = { ...OFF, enabled: true, state: "ready" };

function installBridge(withTouch: boolean): void {
  Object.defineProperty(window, "vex", {
    configurable: true,
    value: {
      secrets: { unlock: mockUnlock, resetToFreshVault: vi.fn() },
      support: { openLogsFolder: vi.fn() },
      ...(withTouch && { biometricUnlock: { status: mockStatus, unlock: mockTouch, enable: vi.fn(), disable: vi.fn() } }),
    },
  });
}

async function renderWith(status: BiometricUnlockStatus): Promise<ReturnType<typeof render>> {
  mockStatus.mockResolvedValue({ ok: true, data: status });
  const view = render(<UnlockScreen />);
  await waitFor(() => {
    expect(mockStatus).toHaveBeenCalled();
  });
  // Let the read settle into the render.
  await waitFor(() => {
    expect(view.container.querySelector("[data-vex-screen='unlock']")).not.toBeNull();
  });
  return view;
}

function touchKey(view: ReturnType<typeof render>): HTMLButtonElement | null {
  return view.container.querySelector<HTMLButtonElement>("[data-vex-unlock-touch-key]");
}

beforeEach(() => {
  mockUnlock.mockReset();
  mockStatus.mockReset();
  mockTouch.mockReset();
  mockBeginUnlockCurtain.mockReset();
  installBridge(true);
  stageVexEnd();
});

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, "vex");
  resetStageVex();
});

describe("UnlockScreen with Touch ID", () => {
  it("draws the screen as before when it is off, not offered, or the bridge cannot answer", async () => {
    for (const status of [OFF, { ...OFF, offered: false, kind: null }]) {
      const view = await renderWith(status);
      expect(touchKey(view)).toBeNull();
      expect(view.container.querySelector("[data-vex-unlock-touch-note]")).toBeNull();
      expect(view.getByRole("button", { name: /^Unlock/ })).toBeTruthy();
      cleanup();
    }
    installBridge(false);
    const view = render(<UnlockScreen />);
    await waitFor(() => {
      expect(view.getByLabelText("Master password")).toBeTruthy();
    });
    expect(touchKey(view)).toBeNull();
  });

  it("leads with Unlock with Touch ID when a touch can open the vault, the password kept under it", async () => {
    const view = await renderWith(READY);
    await waitFor(() => {
      expect(touchKey(view)).not.toBeNull();
    });
    expect(touchKey(view)?.textContent).toContain("Unlock with Touch ID");
    expect(touchKey(view)?.dataset.armed).toBe("true");
    expect(view.getByText("or use your master password")).toBeTruthy();
    expect(view.getByLabelText("Master password")).toBeTruthy();
    // Typing moves the blue to the password's own key.
    fireEvent.input(view.getByLabelText("Master password"), { target: { value: "typed" } });
    expect(touchKey(view)?.dataset.armed).toBe("false");
  });

  it("names Windows Hello on Windows", async () => {
    const view = await renderWith({ ...READY, kind: "windows_hello" });
    await waitFor(() => {
      expect(touchKey(view)?.textContent).toContain("Unlock with Windows Hello");
    });
  });

  it("a touch that unlocks takes the typed password's success path, with no password sent", async () => {
    mockTouch.mockResolvedValue({ ok: true, data: { outcome: "unlocked", status: READY } });
    const view = await renderWith(READY);
    await waitFor(() => {
      expect(touchKey(view)).not.toBeNull();
    });
    fireEvent.click(touchKey(view) ?? document.body);
    await waitFor(() => {
      expect(mockBeginUnlockCurtain).toHaveBeenCalledTimes(1);
    });
    expect(mockTouch).toHaveBeenCalledWith();
    expect(mockUnlock).not.toHaveBeenCalled();
    expect(getStageVex().unlocked).toBe(true);
  });

  it("a cancelled touch says so and keeps the key; the password still works", async () => {
    mockTouch.mockResolvedValue({ ok: true, data: { outcome: "cancelled", status: READY } });
    const view = await renderWith(READY);
    await waitFor(() => {
      expect(touchKey(view)).not.toBeNull();
    });
    fireEvent.click(touchKey(view) ?? document.body);
    await waitFor(() => {
      expect(view.getByText("Touch ID did not unlock Vex. Try again, or use your master password.")).toBeTruthy();
    });
    expect(touchKey(view)).not.toBeNull();
    expect(mockBeginUnlockCurtain).not.toHaveBeenCalled();
  });

  it("the fifth failure falls back to the password with its note and the focus", async () => {
    const paused: BiometricUnlockStatus = { ...READY, state: "paused_attempts" };
    mockTouch.mockResolvedValue({ ok: true, data: { outcome: "fallback", status: paused } });
    const view = await renderWith(READY);
    await waitFor(() => {
      expect(touchKey(view)).not.toBeNull();
    });
    fireEvent.click(touchKey(view) ?? document.body);
    await waitFor(() => {
      expect(view.getByText("Touch ID is paused after 5 tries. Use your master password.")).toBeTruthy();
    });
    expect(touchKey(view)).toBeNull();
    expect(document.activeElement).toBe(view.getByLabelText("Master password"));
  });

  it.each([
    [{ ...READY, state: "needs_password" }, "needs_password", "Touch ID is available after you unlock once."],
    [{ ...READY, state: "paused_error" }, "paused_error", "Touch ID could not be used. Use your master password."],
    [{ ...READY, state: "unavailable", availability: "lockout" }, "unavailable", "Touch ID is not available right now. Use your master password."],
    [{ ...OFF, notice: "fingerprints_changed" }, "fingerprints_changed", "Your fingerprints changed. Turn Touch ID on again in Settings."],
    [{ ...OFF, notice: "password_changed" }, "password_changed", "Your master password changed. Turn Touch ID on again in Settings."],
    [
      { ...OFF, kind: "windows_hello", notice: "fingerprints_changed" },
      "fingerprints_changed",
      "Your Windows Hello sign-in changed. Turn Windows Hello on again in Settings.",
    ],
  ] satisfies ReadonlyArray<readonly [BiometricUnlockStatus, string, string]>)(
    "state %#: the password first, with the note",
    async (status, seam, copy) => {
      const view = await renderWith(status);
      await waitFor(() => {
        expect(view.container.querySelector(`[data-vex-unlock-touch-note="${seam}"]`)?.textContent).toBe(copy);
      });
      expect(touchKey(view)).toBeNull();
      expect(view.getByRole("button", { name: /^Unlock/ })).toBeTruthy();
    },
  );

  it("an error from main is one line, and the password stays", async () => {
    mockTouch.mockResolvedValue({
      ok: false,
      error: { code: "internal.unexpected", domain: "internal", message: "x", retryable: true, userActionable: false, redacted: true, correlationId: "c" },
    });
    const view = await renderWith(READY);
    await waitFor(() => {
      expect(touchKey(view)).not.toBeNull();
    });
    fireEvent.click(touchKey(view) ?? document.body);
    await waitFor(() => {
      expect(view.container.querySelector('[data-vex-unlock-alert="error"]')).not.toBeNull();
    });
    expect(view.getByLabelText("Master password")).toBeTruthy();
  });

  it("never puts a typed password in the DOM around a touch", async () => {
    mockTouch.mockResolvedValue({ ok: true, data: { outcome: "cancelled", status: READY } });
    const view = await renderWith(READY);
    await waitFor(() => {
      expect(touchKey(view)).not.toBeNull();
    });
    fireEvent.input(view.getByLabelText("Master password"), { target: { value: SENTINEL } });
    fireEvent.click(touchKey(view) ?? document.body);
    await waitFor(() => {
      expect(view.container.querySelector('[data-vex-unlock-touch-note="cancelled"]')).not.toBeNull();
    });
    expect(document.documentElement.outerHTML).not.toContain(SENTINEL);
    expect(JSON.stringify(mockTouch.mock.calls)).not.toContain(SENTINEL);
  });
});

function tipOf(view: ReturnType<typeof render>): HTMLElement | null {
  return view.container.querySelector<HTMLElement>("[data-vex-unlock-touch-tip]");
}

describe("the lock screen's tip to turn Touch ID on", () => {
  it("says where to turn it on, under Unlock, while it is offered here and off", async () => {
    const view = await renderWith(OFF);
    await waitFor(() => {
      expect(tipOf(view)?.textContent).toBe("Tip: turn on Unlock with Touch ID in Settings > Vault.");
    });
    // Under Unlock, inside the form, and before the forgot row.
    const unlock = view.getByRole("button", { name: /^Unlock/ });
    const tip = tipOf(view);
    expect(tip?.previousElementSibling).toBe(unlock);
    // Words only: no key, no link, nothing to press.
    expect(tip?.tagName).toBe("P");
    expect(tip?.querySelector("a, button")).toBeNull();
    expect(touchKey(view)).toBeNull();
  });

  it("names Windows Hello on Windows", async () => {
    const view = await renderWith({ ...OFF, kind: "windows_hello" });
    await waitFor(() => {
      expect(tipOf(view)?.textContent).toBe("Tip: turn on Unlock with Windows Hello in Settings > Vault.");
    });
  });

  it.each([
    ["on and ready", READY],
    ["on, waiting for the password once", { ...READY, state: "needs_password" }],
    ["not offered (Linux, no sensor)", { ...OFF, offered: false, kind: null, availability: "unavailable" }],
    ["a dev build without the addon", { ...OFF, availability: "needs_installed_app" }],
    ["no finger enrolled", { ...OFF, availability: "not_enrolled" }],
    ["a system lockout", { ...OFF, availability: "lockout" }],
    ["a notice already says to turn it on again", { ...OFF, notice: "fingerprints_changed" }],
  ] satisfies ReadonlyArray<readonly [string, BiometricUnlockStatus]>)(
    "is not drawn when %s",
    async (_name, status) => {
      mockTouch.mockResolvedValue({ ok: true, data: { outcome: "cancelled", status } });
      const view = await renderWith(status);
      // Let the status read land in the render before asserting the absence.
      await act(async () => {
        await Promise.resolve();
      });
      expect(tipOf(view)).toBeNull();
    },
  );

  it("is not drawn when the bridge cannot answer", async () => {
    installBridge(false);
    const view = render(<UnlockScreen />);
    await waitFor(() => {
      expect(view.getByLabelText("Master password")).toBeTruthy();
    });
    expect(tipOf(view)).toBeNull();
  });
});
