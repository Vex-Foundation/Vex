/**
 * UnlockScreen with the silent Touch ID (macOS): main draws the system's own
 * glyph over the fingerprint cell and the sensor listens with no sheet. The
 * screen starts it by itself, holds an empty placeholder where the glyph
 * sits, never says "Waiting", keeps the password and Unlock usable (Unlock
 * stops the glyph first, and a wrong password puts it back), follows the
 * cell through resizes, stops it when the screen or its form goes, and falls
 * back to the system sheet when main says the glyph cannot be shown.
 */

import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import type { Result } from "@shared/ipc/result.js";
import type {
  BiometricEmbeddedAck,
  BiometricEmbeddedCancelInput,
  BiometricEmbeddedMoveInput,
  BiometricEmbeddedUnlockInput,
  BiometricEmbeddedUnlockResult,
  BiometricUnlockResult,
  BiometricUnlockStatus,
} from "@shared/schemas/biometric-unlock.js";
import type { SecretsUnlockResult } from "@shared/schemas/secrets.js";

const mockUnlock = vi.fn<(input: { password: string }) => Promise<Result<SecretsUnlockResult>>>();
const mockStatus = vi.fn<() => Promise<Result<BiometricUnlockStatus>>>();
const mockSheet = vi.fn<() => Promise<Result<BiometricUnlockResult>>>();
const mockSilent = vi.fn<(input: BiometricEmbeddedUnlockInput) => Promise<Result<BiometricEmbeddedUnlockResult>>>();
const mockMove = vi.fn<(input: BiometricEmbeddedMoveInput) => Promise<Result<BiometricEmbeddedAck>>>();
const mockCancel = vi.fn<(input?: BiometricEmbeddedCancelInput) => Promise<Result<BiometricEmbeddedAck>>>();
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
const { resetStageVex, stageVexEnd } = await import("../../../components/onboarding/stage-vex.js");

const READY: BiometricUnlockStatus = {
  offered: true,
  kind: "touch_id",
  availability: "available",
  enabled: true,
  state: "ready",
  notice: null,
};
const CELL = { x: 600, y: 300, width: 56, height: 56 };
const ACK: Result<BiometricEmbeddedAck> = { ok: true, data: {} };

/** A glyph that keeps listening until the test answers it. */
function listeningForever(): Promise<Result<BiometricEmbeddedUnlockResult>> {
  return new Promise(() => undefined);
}

function installBridge(): void {
  Object.defineProperty(window, "vex", {
    configurable: true,
    value: {
      secrets: { unlock: mockUnlock, resetToFreshVault: vi.fn() },
      support: { openLogsFolder: vi.fn() },
      vaultRecovery: { status: vi.fn(async () => ({ ok: true, data: { configured: false, lapsed: false } })) },
      biometricUnlock: {
        status: mockStatus,
        unlock: mockSheet,
        enable: vi.fn(),
        disable: vi.fn(),
        unlockEmbedded: mockSilent,
        moveEmbedded: mockMove,
        cancelEmbedded: mockCancel,
      },
    },
  });
}

async function renderReady(): Promise<ReturnType<typeof render>> {
  mockStatus.mockResolvedValue({ ok: true, data: READY });
  const view = render(<UnlockScreen />);
  await waitFor(() => {
    expect(mockStatus).toHaveBeenCalled();
  });
  return view;
}

function glyph(view: ReturnType<typeof render>): HTMLElement | null {
  return view.container.querySelector<HTMLElement>("[data-vex-unlock-touch-glyph]");
}

function lineOf(view: ReturnType<typeof render>): HTMLElement | null {
  return view.container.querySelector<HTMLElement>("[data-vex-unlock-touch-line]");
}

let restoreRect: () => void = () => undefined;

beforeEach(() => {
  for (const mock of [mockUnlock, mockStatus, mockSheet, mockSilent, mockMove, mockCancel, mockBeginUnlockCurtain]) mock.mockReset();
  mockCancel.mockResolvedValue(ACK);
  mockMove.mockResolvedValue(ACK);
  // jsdom lays nothing out: every element measures as the fingerprint cell.
  const rectSpy = vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({
    x: CELL.x,
    y: CELL.y,
    left: CELL.x,
    top: CELL.y,
    width: CELL.width,
    height: CELL.height,
    right: CELL.x + CELL.width,
    bottom: CELL.y + CELL.height,
    toJSON: () => CELL,
  });
  restoreRect = () => rectSpy.mockRestore();
  installBridge();
  stageVexEnd();
});

afterEach(async () => {
  cleanup();
  // The screen's own deferred stop runs a task after it goes.
  await new Promise((resolve) => setTimeout(resolve, 0));
  restoreRect();
  Reflect.deleteProperty(window, "vex");
  resetStageVex();
});

describe("UnlockScreen with the silent Touch ID (macOS)", () => {
  it("starts listening by itself over the cell, with an empty placeholder and no Waiting line", async () => {
    mockSilent.mockImplementation(listeningForever);
    const view = await renderReady();
    await waitFor(() => {
      expect(mockSilent).toHaveBeenCalledTimes(1);
    });
    expect(mockSilent).toHaveBeenCalledWith({ rect: CELL });
    expect(mockSheet).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(glyph(view)?.dataset.vexUnlockTouchGlyph).toBe("listening");
    });
    // The system draws the glyph there: the placeholder has nothing of its own.
    const cell = glyph(view);
    expect(cell?.childElementCount).toBe(0);
    expect(cell?.textContent).toBe("");
    expect(cell?.getAttribute("aria-hidden")).toBe("true");
    expect(cell?.closest(".vex-unl__field")).not.toBeNull();
    expect(lineOf(view)?.textContent).toBe("Touch ID or enter your password");
    expect(lineOf(view)?.dataset.vexUnlockTouchLine).toBe("listening");
    expect(view.container.textContent).not.toContain("Waiting");
  });

  // The status is read after mount, so the start comes after StrictMode's
  // rehearsal unmount; this pins the outcome main sees: one start, no stop.
  it("starts once under StrictMode: one start, no stop, no second start", async () => {
    mockSilent.mockImplementation(listeningForever);
    mockStatus.mockResolvedValue({ ok: true, data: READY });
    const view = render(
      <StrictMode>
        <UnlockScreen />
      </StrictMode>,
    );
    await waitFor(() => {
      expect(glyph(view)?.dataset.vexUnlockTouchGlyph).toBe("listening");
    });
    // Past the deferred stop the rehearsal unmount schedules.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    // One start, no stop: main never sees a start, a cancel and a restart.
    expect(mockSilent).toHaveBeenCalledTimes(1);
    expect(mockCancel).not.toHaveBeenCalled();
    expect(glyph(view)?.dataset.vexUnlockTouchGlyph).toBe("listening");
  });

  it("keeps the password and Unlock usable while it listens", async () => {
    mockSilent.mockImplementation(listeningForever);
    const view = await renderReady();
    await waitFor(() => {
      expect(glyph(view)?.dataset.vexUnlockTouchGlyph).toBe("listening");
    });
    fireEvent.input(view.getByLabelText("Master password"), { target: { value: "typed password" } });
    expect(view.getByLabelText("Master password")).toHaveProperty("disabled", false);
    expect(view.getByRole("button", { name: /^Unlock/ })).toHaveProperty("disabled", false);
  });

  it("typing then Unlock stops the glyph first, then unlocks with the password", async () => {
    const order: string[] = [];
    mockSilent.mockImplementation(listeningForever);
    mockCancel.mockImplementation(async () => {
      order.push("cancel touch");
      return ACK;
    });
    mockUnlock.mockImplementation(async () => {
      order.push("unlock with password");
      return { ok: true, data: { unlocked: true } };
    });
    const view = await renderReady();
    await waitFor(() => {
      expect(glyph(view)?.dataset.vexUnlockTouchGlyph).toBe("listening");
    });
    const field = view.getByLabelText("Master password");
    if (!(field instanceof HTMLInputElement)) throw new Error("no password field");
    field.value = "correct password";
    fireEvent.input(field);
    fireEvent.click(view.getByRole("button", { name: /^Unlock/ }));
    await waitFor(() => {
      expect(mockBeginUnlockCurtain).toHaveBeenCalledTimes(1);
    });
    expect(order).toEqual(["cancel touch", "unlock with password"]);
    expect(mockUnlock).toHaveBeenCalledWith({ password: "correct password" });
  });

  it("listens again after a wrong password", async () => {
    mockSilent.mockImplementation(listeningForever);
    mockUnlock.mockResolvedValue({
      ok: false,
      error: {
        code: "wallet.password_invalid",
        domain: "wallet",
        message: "Master password is incorrect.",
        retryable: true,
        userActionable: true,
        redacted: true,
        correlationId: "t",
      },
    });
    const view = await renderReady();
    await waitFor(() => {
      expect(mockSilent).toHaveBeenCalledTimes(1);
    });
    const field = view.getByLabelText("Master password");
    if (!(field instanceof HTMLInputElement)) throw new Error("no password field");
    field.value = "wrong password";
    fireEvent.input(field);
    fireEvent.click(view.getByRole("button", { name: /^Unlock/ }));
    await waitFor(() => {
      expect(mockSilent).toHaveBeenCalledTimes(2);
    });
    expect(mockCancel).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(glyph(view)?.dataset.vexUnlockTouchGlyph).toBe("listening");
    });
    // Listening again does not wipe the reason the password was refused.
    expect(view.getByText("Master password is incorrect.")).toBeTruthy();
  });

  it("a touch that does not unlock says so quietly; the key in the cell listens again", async () => {
    mockSilent.mockResolvedValueOnce({ ok: true, data: { outcome: "cancelled", status: READY } });
    mockSilent.mockImplementation(listeningForever);
    const view = await renderReady();
    await waitFor(() => {
      expect(view.getByText("Touch ID did not unlock Vex. Try again, or use your master password.")).toBeTruthy();
    });
    const key = view.getByRole("button", { name: "Unlock with Touch ID" });
    expect(key.dataset.vexUnlockTouchGlyph).toBe("idle");
    fireEvent.click(key);
    await waitFor(() => {
      expect(mockSilent).toHaveBeenCalledTimes(2);
    });
    expect(mockSheet).not.toHaveBeenCalled();
  });

  it("a touch that unlocks takes the typed password's success path", async () => {
    mockSilent.mockResolvedValue({ ok: true, data: { outcome: "unlocked", status: READY } });
    await renderReady();
    await waitFor(() => {
      expect(mockBeginUnlockCurtain).toHaveBeenCalledTimes(1);
    });
    expect(mockUnlock).not.toHaveBeenCalled();
  });

  it("falls back to the system sheet, started at once, when the glyph cannot be shown", async () => {
    mockSilent.mockResolvedValue({ ok: true, data: { outcome: "sheet", status: READY } });
    mockSheet.mockReturnValue(new Promise(() => undefined));
    const view = await renderReady();
    await waitFor(() => {
      expect(mockSheet).toHaveBeenCalledTimes(1);
    });
    await waitFor(() => {
      expect(lineOf(view)?.textContent).toBe("Waiting for Touch ID…");
    });
    expect(glyph(view)).toBeNull();
    expect(mockSilent).toHaveBeenCalledTimes(1);
  });

  it("follows the cell when the window resizes", async () => {
    mockSilent.mockImplementation(listeningForever);
    const view = await renderReady();
    await waitFor(() => {
      expect(glyph(view)?.dataset.vexUnlockTouchGlyph).toBe("listening");
    });
    // The resize listener attaches in an effect after "listening" renders;
    // on a loaded machine a single resize can land before it. Resize until
    // the glyph follows, as a person dragging the window would.
    await waitFor(() => {
      fireEvent(window, new Event("resize"));
      // Only the lock screen's own glyph: never a confirmation's.
      expect(mockMove).toHaveBeenCalledWith({ rect: CELL, purpose: "unlock" });
    });
  });

  it("stops when the reset panel takes the form's place, and when the screen goes", async () => {
    mockSilent.mockImplementation(listeningForever);
    const view = await renderReady();
    await waitFor(() => {
      expect(glyph(view)?.dataset.vexUnlockTouchGlyph).toBe("listening");
    });
    fireEvent.click(view.getByRole("button", { name: /I forgot my password/ }));
    await waitFor(() => {
      expect(mockCancel).toHaveBeenCalledTimes(1);
    });
    expect(mockCancel.mock.calls[0]).toEqual([{ purpose: "unlock" }]);

    cleanup();
    mockCancel.mockClear();
    const again = await renderReady();
    await waitFor(() => {
      expect(glyph(again)?.dataset.vexUnlockTouchGlyph).toBe("listening");
    });
    again.unmount();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
    expect(mockCancel).toHaveBeenCalledTimes(1);
    expect(mockCancel.mock.calls[0]).toEqual([{ purpose: "unlock" }]);
  });

  it("waits for the window's first focus when it is not focused", async () => {
    const hasFocus = vi.spyOn(document, "hasFocus").mockReturnValue(false);
    try {
      mockSilent.mockImplementation(listeningForever);
      const view = await renderReady();
      await waitFor(() => {
        expect(glyph(view)).not.toBeNull();
      });
      expect(mockSilent).not.toHaveBeenCalled();
      fireEvent.focus(window);
      await waitFor(() => {
        expect(mockSilent).toHaveBeenCalledTimes(1);
      });
    } finally {
      hasFocus.mockRestore();
    }
  });
});
