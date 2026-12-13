/**
 * Settings > Vault's Unlock with Touch ID / Windows Hello row: hidden where
 * main does not offer it (Linux, no sensor), held with its reason where the
 * machine cannot (a dev build, no finger), the password asked once to turn
 * it on, off at once, main's notice after a fingerprint change, and the
 * typed password never in the DOM.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import type { Result } from "@shared/ipc/result.js";
import type {
  BiometricDisableResult,
  BiometricEnableResult,
  BiometricUnlockStatus,
} from "@shared/schemas/biometric-unlock.js";

const SENTINEL = "vex-sentinel-SETTINGS-TOUCH-ID-0xFACE";

const mockStatus = vi.fn<() => Promise<Result<BiometricUnlockStatus>>>();
const mockEnable = vi.fn<(input: { password: string }) => Promise<Result<BiometricEnableResult>>>();
const mockDisable = vi.fn<() => Promise<Result<BiometricDisableResult>>>();

const { SettingsBiometricRow } = await import("../SettingsBiometricRow.js");

const OFF: BiometricUnlockStatus = {
  offered: true,
  kind: "touch_id",
  availability: "available",
  enabled: false,
  state: "off",
  notice: null,
};
const ON: BiometricUnlockStatus = { ...OFF, enabled: true, state: "ready" };

async function renderWith(status: BiometricUnlockStatus): Promise<ReturnType<typeof render>> {
  mockStatus.mockResolvedValue({ ok: true, data: status });
  const view = render(<SettingsBiometricRow />);
  await waitFor(() => {
    expect(mockStatus).toHaveBeenCalled();
  });
  return view;
}

async function rowOf(view: ReturnType<typeof render>): Promise<HTMLElement> {
  return waitFor(() => {
    const row = view.container.querySelector<HTMLElement>("[data-vex-settings-biometric]");
    if (row === null) throw new Error("row not drawn yet");
    return row;
  });
}

function switchOf(view: ReturnType<typeof render>): HTMLButtonElement {
  const button = view.container.querySelector<HTMLButtonElement>("[data-vex-settings-biometric-switch]");
  if (button === null) throw new Error("switch not drawn");
  return button;
}

beforeEach(() => {
  mockStatus.mockReset();
  mockEnable.mockReset();
  mockDisable.mockReset();
  Object.defineProperty(window, "vex", {
    configurable: true,
    value: { biometricUnlock: { status: mockStatus, enable: mockEnable, disable: mockDisable, unlock: vi.fn() } },
  });
});

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, "vex");
});

describe("SettingsBiometricRow", () => {
  it("draws nothing where it is not offered (Linux, no sensor) or the status cannot be read", async () => {
    const view = await renderWith({ ...OFF, offered: false, kind: null, availability: "unavailable" });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(view.container.innerHTML).toBe("");
    cleanup();
    mockStatus.mockReset();
    mockStatus.mockResolvedValue({
      ok: false,
      error: { code: "internal.unexpected", domain: "internal", message: "x", retryable: true, userActionable: false, redacted: true, correlationId: "c" },
    });
    const refused = render(<SettingsBiometricRow />);
    await waitFor(() => {
      expect(mockStatus).toHaveBeenCalled();
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(refused.container.innerHTML).toBe("");
  });

  it("reads Unlock with Touch ID on a Mac and Unlock with Windows Hello on Windows", async () => {
    const mac = await renderWith(OFF);
    expect((await rowOf(mac)).textContent).toContain("Unlock with Touch ID");
    expect(switchOf(mac).getAttribute("aria-checked")).toBe("false");
    cleanup();
    const win = await renderWith({ ...OFF, kind: "windows_hello" });
    expect((await rowOf(win)).textContent).toContain("Unlock with Windows Hello");
  });

  it("a dev build is held: Available in the installed app", async () => {
    const view = await renderWith({ ...OFF, availability: "needs_installed_app" });
    expect((await rowOf(view)).textContent).toContain("Available in the installed app.");
    expect(switchOf(view).disabled).toBe(true);
  });

  it("no finger enrolled is held with where to add one", async () => {
    const view = await renderWith({ ...OFF, availability: "not_enrolled" });
    expect((await rowOf(view)).textContent).toContain("Add a fingerprint in System Settings");
    expect(switchOf(view).disabled).toBe(true);
  });

  it("turning on asks for the password once, then main asks for the touch", async () => {
    mockEnable.mockResolvedValue({ ok: true, data: { outcome: "enabled", status: ON } });
    const view = await renderWith(OFF);
    await rowOf(view);
    fireEvent.click(switchOf(view));
    const field = view.getByLabelText(/Enter your master password to turn on Touch ID/);
    const turnOn = view.getByRole("button", { name: "Turn on Touch ID" });
    expect(turnOn.hasAttribute("disabled")).toBe(true);
    fireEvent.input(field, { target: { value: SENTINEL } });
    expect(turnOn.hasAttribute("disabled")).toBe(false);
    expect(document.documentElement.outerHTML).not.toContain(SENTINEL);
    fireEvent.click(turnOn);
    await waitFor(() => {
      expect(view.container.querySelector('[data-vex-settings-biometric="on"]')).not.toBeNull();
    });
    expect(mockEnable).toHaveBeenCalledWith({ password: SENTINEL });
    expect(view.container.querySelector("[data-vex-settings-biometric-ask]")).toBeNull();
    expect(switchOf(view).getAttribute("aria-checked")).toBe("true");
    expect(document.documentElement.outerHTML).not.toContain(SENTINEL);
  });

  it("a wrong password or a cancelled touch leaves it off and says why", async () => {
    mockEnable.mockResolvedValueOnce({
      ok: false,
      error: {
        code: "wallet.password_invalid",
        domain: "wallet",
        message: "Master password is incorrect.",
        retryable: true,
        userActionable: true,
        redacted: true,
        correlationId: "c",
      },
    });
    const view = await renderWith(OFF);
    await rowOf(view);
    fireEvent.click(switchOf(view));
    fireEvent.input(view.getByLabelText(/Enter your master password/), { target: { value: SENTINEL } });
    fireEvent.click(view.getByRole("button", { name: "Turn on Touch ID" }));
    await waitFor(() => {
      expect(view.container.querySelector("[data-vex-settings-biometric-message]")).not.toBeNull();
    });
    expect(view.container.querySelector('[data-vex-settings-biometric="off"]')).not.toBeNull();

    mockEnable.mockResolvedValueOnce({ ok: true, data: { outcome: "cancelled", status: OFF } });
    fireEvent.click(view.getByRole("button", { name: "Turn on Touch ID" }));
    await waitFor(() => {
      expect(view.getByText("Touch ID was not turned on.")).toBeTruthy();
    });
    expect(document.documentElement.outerHTML).not.toContain(SENTINEL);
  });

  it("Cancel closes the ask and empties the field", async () => {
    const view = await renderWith(OFF);
    await rowOf(view);
    fireEvent.click(switchOf(view));
    fireEvent.input(view.getByLabelText(/Enter your master password/), { target: { value: SENTINEL } });
    fireEvent.click(view.getByRole("button", { name: "Cancel" }));
    expect(view.container.querySelector("[data-vex-settings-biometric-ask]")).toBeNull();
    expect(mockEnable).not.toHaveBeenCalled();
  });

  it("turning off needs no password and forgets it at once", async () => {
    mockDisable.mockResolvedValue({ ok: true, data: { status: OFF } });
    const view = await renderWith(ON);
    await rowOf(view);
    fireEvent.click(switchOf(view));
    await waitFor(() => {
      expect(view.container.querySelector('[data-vex-settings-biometric="off"]')).not.toBeNull();
    });
    expect(mockDisable).toHaveBeenCalledTimes(1);
    expect(view.container.querySelector("[data-vex-settings-biometric-ask]")).toBeNull();
  });

  it("on and unavailable stays pressable, so it can still be turned off", async () => {
    const view = await renderWith({ ...ON, availability: "lockout", state: "unavailable" });
    await rowOf(view);
    expect(switchOf(view).disabled).toBe(false);
  });

  it("carries main's notice after the fingerprints changed, and Dismiss clears it", async () => {
    mockDisable.mockResolvedValue({ ok: true, data: { status: OFF } });
    const view = await renderWith({ ...OFF, notice: "fingerprints_changed" });
    await rowOf(view);
    expect(view.getByText(/Your fingerprints changed\. Turn Touch ID on again in Settings\./)).toBeTruthy();
    fireEvent.click(view.getByRole("button", { name: "Dismiss" }));
    await waitFor(() => {
      expect(view.container.querySelector("[data-vex-settings-biometric-notice]")).toBeNull();
    });
  });
});
