/**
 * Settings > Vault > Recovery code: the real `SettingsRecoveryRow` and
 * `RecoveryCodeDialog` over a stand-in `window.vex`.
 *
 * Regressions this catches:
 * - a row that does not say whether a code is set up, or that a password
 *   change made it lapse;
 * - "Make a new code" without the warning that the old code stops working;
 * - anything but `{ password }` reaching main, or a password left in its field;
 * - a wrong password not shown under its own field;
 * - the code not shown, Done enabled before the last group is typed back, or
 *   the code kept on the page after the dialog closes;
 * - a busy dialog that Escape can close.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Result, VexError } from "@shared/ipc/result.js";
import type {
  VaultRecoveryCreateInput,
  VaultRecoveryCreateResult,
  VaultRecoveryStatus,
} from "@shared/schemas/vault-recovery.js";

const PASSWORD = "the-master-password-SENTINEL";
const CODE = "VEXR-ABCDE-FGHJK-MNPQR-STVWX-YZ234-Q7R8S";

const status = vi.fn<() => Promise<Result<VaultRecoveryStatus>>>();
const create = vi.fn<(input: VaultRecoveryCreateInput) => Promise<Result<VaultRecoveryCreateResult>>>();

function refusal<T>(code: VexError["code"], message: string): Result<T> {
  return {
    ok: false,
    error: { code, domain: "wallet", message, retryable: true, userActionable: true, redacted: true, correlationId: "c" },
  };
}

function statusIs(next: VaultRecoveryStatus): void {
  status.mockResolvedValue({ ok: true, data: next });
}

beforeEach(() => {
  status.mockReset();
  create.mockReset();
  statusIs({ configured: false, lapsed: false });
  create.mockResolvedValue({ ok: true, data: { code: CODE } });
  Object.defineProperty(window, "vex", { configurable: true, value: { vaultRecovery: { status, create } } });
});

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, "vex");
});

const { SettingsRecoveryRow } = await import("../password/SettingsRecoveryRow.js");

async function renderRow(state: "off" | "on" | "lapsed"): Promise<HTMLElement> {
  const view = render(<SettingsRecoveryRow />);
  await waitFor(() => {
    expect(view.container.querySelector(`[data-vex-settings-recovery='${state}']`)).not.toBeNull();
  });
  const row = view.container.querySelector<HTMLElement>("[data-vex-settings-recovery]");
  if (row === null) throw new Error("no recovery row");
  return row;
}

function passwordField(): HTMLInputElement {
  const field = document.querySelector<HTMLInputElement>("[data-vex-recovery-dialog-password]");
  if (field === null) throw new Error("no password field");
  return field;
}

describe("Settings > Vault > Recovery code", () => {
  it("says Not set up and offers Create code when there is no code", async () => {
    const row = await renderRow("off");
    expect(row.textContent).toContain("Recovery code");
    expect(row.textContent).toContain("Not set up.");
    expect(screen.getByRole("button", { name: "Create code" })).toBeTruthy();
  });

  it("says Set up and offers Make a new code when there is one", async () => {
    statusIs({ configured: true, lapsed: false });
    const row = await renderRow("on");
    expect(row.textContent).toContain("Set up.");
    expect(screen.getByRole("button", { name: "Make a new code" })).toBeTruthy();
  });

  it("says the code needs making again after a password change it could not follow", async () => {
    statusIs({ configured: false, lapsed: true });
    const row = await renderRow("lapsed");
    expect(row.textContent).toContain("Your code stopped working when the master password changed. Make a new code.");
    expect(screen.getByRole("button", { name: "Create code" })).toBeTruthy();
  });

  it("a new code warns that the old one stops working", async () => {
    statusIs({ configured: true, lapsed: false });
    await renderRow("on");
    fireEvent.click(screen.getByRole("button", { name: "Make a new code" }));
    expect(await screen.findByRole("heading", { name: "Make a new recovery code" })).toBeTruthy();
    expect(screen.getByText("Your old code stops working as soon as the new one is made.")).toBeTruthy();
  });

  it("asks for the master password, sends only it, shows the code once and wipes the field", async () => {
    await renderRow("off");
    fireEvent.click(screen.getByRole("button", { name: "Create code" }));
    await screen.findByRole("heading", { name: "Create a recovery code" });
    expect(screen.queryByText(/old code stops working/)).toBeNull();
    const make = screen.getByRole("button", { name: "Make code" });
    expect(make).toHaveProperty("disabled", true);
    const field = passwordField();
    fireEvent.change(field, { target: { value: PASSWORD } });
    expect(make).toHaveProperty("disabled", false);
    fireEvent.click(make);
    await screen.findByRole("heading", { name: "Save your recovery code" });
    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith({ password: PASSWORD });
    expect(document.body.innerHTML).not.toContain("SENTINEL");
    expect(document.querySelector("[data-vex-recovery-code]")?.textContent).toContain(CODE);
    // The row moves to Set up as soon as main made the code.
    expect(document.querySelector("[data-vex-settings-recovery='on']")).not.toBeNull();
  });

  it("Done waits for the last group; closing leaves no code on the page", async () => {
    await renderRow("off");
    fireEvent.click(screen.getByRole("button", { name: "Create code" }));
    await screen.findByRole("heading", { name: "Create a recovery code" });
    fireEvent.change(passwordField(), { target: { value: PASSWORD } });
    fireEvent.click(screen.getByRole("button", { name: "Make code" }));
    await screen.findByRole("heading", { name: "Save your recovery code" });
    const done = screen.getByRole("button", { name: "Done" });
    expect(done).toHaveProperty("disabled", true);
    expect(screen.getByText("The code is made. If you close now, make sure you wrote it down.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Type the last group to confirm you saved it"), { target: { value: "q7r8s" } });
    await waitFor(() => {
      expect(done).toHaveProperty("disabled", false);
    });
    expect(screen.queryByRole("button", { name: "Close without confirming" })).toBeNull();
    fireEvent.click(done);
    await waitFor(() => {
      expect(document.body.innerHTML).not.toContain(CODE);
    });
  });

  it("a wrong password is said under its field, and the dialog stays on the password", async () => {
    create.mockResolvedValue(refusal("wallet.password_invalid", "That password is not right."));
    await renderRow("off");
    fireEvent.click(screen.getByRole("button", { name: "Create code" }));
    await screen.findByRole("heading", { name: "Create a recovery code" });
    fireEvent.change(passwordField(), { target: { value: PASSWORD } });
    fireEvent.click(screen.getByRole("button", { name: "Make code" }));
    const error = await screen.findByText("That password is not right.");
    expect(error.getAttribute("data-vex-recovery-dialog-error")).toBe("password");
    expect(passwordField().value).toBe("");
    expect(passwordField().getAttribute("aria-invalid")).toBe("true");
    expect(document.querySelector("[data-vex-settings-recovery='off']")).not.toBeNull();
  });

  it("holds its keys while main makes the code, and Escape does not close it", async () => {
    let resolve: (value: Result<VaultRecoveryCreateResult>) => void = () => undefined;
    create.mockReturnValue(
      new Promise((done) => {
        resolve = done;
      }),
    );
    await renderRow("off");
    fireEvent.click(screen.getByRole("button", { name: "Create code" }));
    await screen.findByRole("heading", { name: "Create a recovery code" });
    fireEvent.change(passwordField(), { target: { value: PASSWORD } });
    fireEvent.click(screen.getByRole("button", { name: "Make code" }));
    const busy = await screen.findByRole("button", { name: "Making code…" });
    expect(busy).toHaveProperty("disabled", true);
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveProperty("disabled", true);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    expect(screen.getByRole("heading", { name: "Create a recovery code" })).toBeTruthy();
    resolve({ ok: true, data: { code: CODE } });
    await screen.findByRole("heading", { name: "Save your recovery code" });
  });
});
