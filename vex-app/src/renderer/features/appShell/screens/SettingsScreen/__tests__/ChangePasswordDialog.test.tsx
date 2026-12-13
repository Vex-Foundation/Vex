/**
 * Settings > Vault > Change password: the real `SettingsPasswordRow` and
 * `ChangePasswordDialog` over a stand-in `window.vex`. The strength hook is
 * stood in for (its zxcvbn scoring has its own suite), so each case decides
 * whether the new password clears setup's gate.
 *
 * Regressions this catches:
 * - the Change password key enabled before the current password, a new one
 *   that clears setup's floor and strength gate, and a matching confirmation;
 * - anything but `{ currentPassword, newPassword }` reaching main;
 * - a busy dialog that Cancel or Escape can close, or whose fields stay live;
 * - a password left in a field after the call returns;
 * - a wrong current password not shown under its own field, or a refusal
 *   from main not shown in main's own words;
 * - "Password changed" without its next step, or Make a new backup not
 *   running Export all wallets;
 * - a reopened dialog that keeps the last outcome.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Result, VexError } from "@shared/ipc/result.js";
import type { SecretsChangePasswordInput, SecretsChangePasswordResult } from "@shared/schemas/secrets.js";
import type { WalletExportAllResult } from "@shared/schemas/wallets.js";
import type { PasswordStrengthState } from "../../../../wizard/steps/keystore/useMasterPasswordStrength.js";

const CURRENT = "old-password-1";
const NEW = "correct horse battery staple";

const changePassword = vi.fn<(input: SecretsChangePasswordInput) => Promise<Result<SecretsChangePasswordResult>>>();
const walletExportAll = vi.fn<(input: Record<string, never>) => Promise<Result<WalletExportAllResult>>>();
const strength = vi.fn<(password: string) => PasswordStrengthState>();

vi.mock("../../../../wizard/steps/keystore/useMasterPasswordStrength.js", () => ({
  useMasterPasswordStrength: (password: string) => strength(password),
  MIN_ACCEPTABLE_SCORE: 3,
}));

function score(value: number): PasswordStrengthState {
  return {
    ready: true,
    score: value,
    label: value >= 4 ? "strong" : value >= 3 ? "good" : value >= 2 ? "fair" : "weak",
    warning: null,
    suggestions: [],
    meetsMinimumScore: value >= 3,
  };
}

function refusal<T>(code: VexError["code"], message: string): Result<T> {
  return {
    ok: false,
    error: { code, domain: "wallet", message, retryable: true, userActionable: true, redacted: true, correlationId: "c" },
  };
}

beforeEach(() => {
  changePassword.mockReset();
  walletExportAll.mockReset();
  strength.mockReset();
  strength.mockImplementation((password) => score(password.length === 0 ? 0 : 4));
  Object.defineProperty(window, "vex", {
    configurable: true,
    value: { secrets: { changePassword }, onboarding: { walletExportAll } },
  });
});

afterEach(() => {
  cleanup();
});

const { SettingsPasswordRow } = await import("../password/SettingsPasswordRow.js");
const copy = await import("../password/password-change-copy.js");

function renderRow(): void {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <SettingsPasswordRow />
    </QueryClientProvider>,
  );
}

function openDialog(): HTMLElement {
  fireEvent.click(screen.getByRole("button", { name: copy.PASSWORD_ROW_KEY }));
  return screen.getByRole("dialog");
}

const field = (dialog: HTMLElement, label: string): HTMLInputElement =>
  within(dialog).getByLabelText(label, { selector: "input" });

const submitKey = (dialog: HTMLElement): HTMLButtonElement =>
  dialog.querySelector<HTMLButtonElement>("[data-vex-change-password-submit]") as HTMLButtonElement;

function fill(dialog: HTMLElement, current: string, next: string, confirm: string): void {
  fireEvent.change(field(dialog, copy.CURRENT_LABEL), { target: { value: current } });
  fireEvent.input(field(dialog, copy.NEW_LABEL), { target: { value: next } });
  fireEvent.input(field(dialog, copy.CONFIRM_LABEL), { target: { value: confirm } });
}

async function filledAndReady(): Promise<HTMLElement> {
  renderRow();
  const dialog = openDialog();
  fill(dialog, CURRENT, NEW, NEW);
  await waitFor(() => expect(submitKey(dialog).disabled).toBe(false));
  return dialog;
}

describe("Settings > Vault > Password row", () => {
  it("names the password, says what it seals and opens the dialog from a quiet key", () => {
    renderRow();
    const row = screen.getByRole("region", { name: copy.PASSWORD_ROW_TITLE });
    expect(within(row).getByText(copy.PASSWORD_ROW_HELP)).toBeTruthy();
    const key = within(row).getByRole("button", { name: copy.PASSWORD_ROW_KEY });
    expect(key.getAttribute("data-vex-button")).toBe("quiet");
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(key);
    expect(screen.getByRole("dialog")).toBeTruthy();
  });
});

describe("ChangePasswordDialog", () => {
  it("opens on an empty form with the required line, Cancel and the one blue key held", () => {
    renderRow();
    const dialog = openDialog();
    expect(within(dialog).getByText(copy.DIALOG_TITLE, { selector: "h2" })).toBeTruthy();
    expect(within(dialog).getByText(copy.DIALOG_LINE)).toBeTruthy();
    for (const label of [copy.CURRENT_LABEL, copy.NEW_LABEL, copy.CONFIRM_LABEL]) {
      expect(field(dialog, label).value).toBe("");
      expect(field(dialog, label).type).toBe("password");
    }
    const cancel = within(dialog).getByRole("button", { name: copy.CANCEL_KEY });
    expect(cancel.getAttribute("data-vex-button")).toBe("quiet");
    const primaries = Array.from(dialog.querySelectorAll('[data-vex-button="primary"]'));
    expect(primaries).toEqual([submitKey(dialog)]);
    expect(submitKey(dialog).textContent).toBe(copy.SUBMIT_KEY);
    expect(submitKey(dialog).disabled).toBe(true);
  });

  it("holds the key until the current password, a strong new one and its match are all in", async () => {
    renderRow();
    const dialog = openDialog();

    fill(dialog, "", NEW, NEW);
    await waitFor(() => expect(field(dialog, copy.CONFIRM_LABEL).value).toBe(NEW));
    expect(submitKey(dialog).disabled).toBe(true);

    // Under setup's floor of ten characters.
    fill(dialog, CURRENT, "short-pw1", "short-pw1");
    await waitFor(() => expect(field(dialog, copy.NEW_LABEL).value).toBe("short-pw1"));
    expect(submitKey(dialog).disabled).toBe(true);

    // Long enough but below setup's strength gate.
    strength.mockImplementation(() => score(2));
    fill(dialog, CURRENT, "aaaaaaaaaaaa", "aaaaaaaaaaaa");
    await waitFor(() => expect(field(dialog, copy.NEW_LABEL).value).toBe("aaaaaaaaaaaa"));
    expect(submitKey(dialog).disabled).toBe(true);

    // Strong, but the confirmation differs: setup's own words under it.
    strength.mockImplementation(() => score(4));
    fill(dialog, CURRENT, NEW, `${NEW}!`);
    expect(await within(dialog).findByText("Passwords do not match.")).toBeTruthy();
    expect(submitKey(dialog).disabled).toBe(true);

    fill(dialog, CURRENT, NEW, NEW);
    await waitFor(() => expect(submitKey(dialog).disabled).toBe(false));
    expect(within(dialog).queryByText("Passwords do not match.")).toBeNull();
    expect(changePassword).not.toHaveBeenCalled();
  });

  it("sends exactly the two passwords, holds every key while main works, then shows Password changed with empty fields gone", async () => {
    let settle: (result: Result<SecretsChangePasswordResult>) => void = () => undefined;
    changePassword.mockImplementation(
      () =>
        new Promise((resolve) => {
          settle = resolve;
        }),
    );
    const dialog = await filledAndReady();
    const current = field(dialog, copy.CURRENT_LABEL);
    const next = field(dialog, copy.NEW_LABEL);
    const confirm = field(dialog, copy.CONFIRM_LABEL);

    fireEvent.click(submitKey(dialog));
    await waitFor(() => expect(changePassword).toHaveBeenCalledTimes(1));
    expect(changePassword.mock.calls[0]?.[0]).toEqual({ currentPassword: CURRENT, newPassword: NEW });

    expect(dialog.getAttribute("data-vex-change-password")).toBe("busy");
    expect(within(dialog).getByText(copy.BUSY_LINE)).toBeTruthy();
    expect(submitKey(dialog).textContent).toBe(copy.SUBMIT_BUSY_KEY);
    expect(submitKey(dialog).disabled).toBe(true);
    expect((within(dialog).getByRole("button", { name: copy.CANCEL_KEY }) as HTMLButtonElement).disabled).toBe(true);
    for (const input of [current, next, confirm]) expect(input.disabled).toBe(true);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    expect(screen.getByRole("dialog")).toBe(dialog);

    await act(async () => {
      settle({ ok: true, data: { changed: true } });
      await Promise.resolve();
    });
    await waitFor(() => expect(dialog.getAttribute("data-vex-change-password")).toBe("done"));
    expect(within(dialog).getByText(copy.DONE_TITLE, { selector: "h2" })).toBeTruthy();
    expect(within(dialog).getByText(copy.DONE_LINE)).toBeTruthy();
    expect(within(dialog).getByText(copy.DONE_BACKUP_LINE)).toBeTruthy();
    for (const input of [current, next, confirm]) expect(input.value).toBe("");
    expect(dialog.querySelectorAll("input")).toHaveLength(0);
    const close = dialog.querySelector("[data-vex-change-password-close]");
    expect(close?.textContent).toBe(copy.CLOSE_KEY);
    expect(close?.getAttribute("data-vex-button")).toBe("quiet");
    expect(within(dialog).getByRole("button", { name: copy.BACKUP_KEY }).getAttribute("data-vex-button")).toBe("primary");
  });

  it("puts a wrong current password under its own field, clears only that field and keeps the dialog open", async () => {
    changePassword.mockResolvedValue(refusal("wallet.password_invalid", "The current password is incorrect."));
    const dialog = await filledAndReady();
    fireEvent.click(submitKey(dialog));

    const error = await within(dialog).findByText(copy.WRONG_CURRENT, { selector: "[data-vex-change-password-error]" });
    expect(error.getAttribute("data-vex-change-password-error")).toBe("current");
    const current = field(dialog, copy.CURRENT_LABEL);
    expect(current.getAttribute("aria-invalid")).toBe("true");
    expect(current.getAttribute("aria-describedby")).toBe(error.id);
    expect(current.value).toBe("");
    expect(document.activeElement).toBe(current);
    expect(field(dialog, copy.NEW_LABEL).value).toBe(NEW);
    expect(dialog.getAttribute("data-vex-change-password")).toBe("form");
    expect(submitKey(dialog).disabled).toBe(true);
    expect(dialog.querySelector("[data-vex-change-password-refusal]")).toBeNull();

    // Typing again clears the line.
    fireEvent.change(current, { target: { value: CURRENT } });
    expect(within(dialog).queryByText(copy.WRONG_CURRENT, { selector: "[data-vex-change-password-error]" })).toBeNull();
  });

  it("shows a refusal from main in main's own words and leaves the form as it was", async () => {
    const busy = "An approval is waiting for your answer. Approve or reject it, then change the password.";
    changePassword.mockResolvedValue(refusal("secrets.change_busy", busy));
    const dialog = await filledAndReady();
    fireEvent.click(submitKey(dialog));

    const slot = await waitFor(() => {
      const found = dialog.querySelector("[data-vex-change-password-refusal]");
      expect(found).not.toBeNull();
      return found as HTMLElement;
    });
    expect(within(slot).getByText(busy)).toBeTruthy();
    expect(dialog.getAttribute("data-vex-change-password")).toBe("form");
    expect(field(dialog, copy.CURRENT_LABEL).value).toBe(CURRENT);
    expect(submitKey(dialog).disabled).toBe(false);
  });

  it("Make a new backup runs Export all wallets and says how many files it wrote", async () => {
    changePassword.mockResolvedValue({ ok: true, data: { changed: true } });
    walletExportAll.mockResolvedValueOnce({ ok: true, data: { files: ["a.json", "b.json"] } });
    const dialog = await filledAndReady();
    fireEvent.click(submitKey(dialog));
    const backup = await within(dialog).findByRole("button", { name: copy.BACKUP_KEY });

    fireEvent.click(backup);
    expect(await within(dialog).findByText(copy.backupDoneLine(2))).toBeTruthy();
    expect(walletExportAll).toHaveBeenCalledTimes(1);
    expect(walletExportAll.mock.calls[0]?.[0]).toEqual({});
    // Done: the ask and its key go, the title says so, Close is all that is left.
    expect(within(dialog).getByRole("heading", { name: copy.BACKED_UP_TITLE })).toBeTruthy();
    expect(within(dialog).queryByText(copy.DONE_BACKUP_LINE)).toBeNull();
    expect(within(dialog).queryByRole("button", { name: copy.BACKUP_KEY })).toBeNull();
    expect(within(dialog).getAllByRole("button", { name: copy.CLOSE_KEY }).length).toBeGreaterThan(0);
  });

  it("a cancelled folder picker says nothing; a failed export shows its sentence", async () => {
    changePassword.mockResolvedValue({ ok: true, data: { changed: true } });
    walletExportAll.mockResolvedValueOnce(refusal("internal.cancelled", "Export cancelled."));
    walletExportAll.mockResolvedValueOnce(refusal("internal.unexpected", "The folder could not be written."));
    const dialog = await filledAndReady();
    fireEvent.click(submitKey(dialog));
    const backup = await within(dialog).findByRole("button", { name: copy.BACKUP_KEY });

    fireEvent.click(backup);
    await waitFor(() => expect(walletExportAll).toHaveBeenCalledTimes(1));
    await waitFor(() => expect((backup as HTMLButtonElement).disabled).toBe(false));
    expect(within(dialog).queryByText("Export cancelled.")).toBeNull();

    fireEvent.click(backup);
    expect(await within(dialog).findByText("The folder could not be written.")).toBeTruthy();
  });

  it("Cancel closes and wipes the fields; a reopened dialog starts on an empty form", async () => {
    changePassword.mockResolvedValue({ ok: true, data: { changed: true } });
    renderRow();
    let dialog = openDialog();
    fill(dialog, CURRENT, NEW, NEW);
    fireEvent.click(within(dialog).getByRole("button", { name: copy.CANCEL_KEY }));
    expect(screen.queryByRole("dialog")).toBeNull();

    dialog = openDialog();
    for (const label of [copy.CURRENT_LABEL, copy.NEW_LABEL, copy.CONFIRM_LABEL]) expect(field(dialog, label).value).toBe("");

    fill(dialog, CURRENT, NEW, NEW);
    await waitFor(() => expect(submitKey(dialog).disabled).toBe(false));
    fireEvent.click(submitKey(dialog));
    await within(dialog).findByRole("button", { name: copy.BACKUP_KEY });
    fireEvent.click(dialog.querySelector("[data-vex-change-password-close]") as HTMLElement);
    expect(screen.queryByRole("dialog")).toBeNull();

    dialog = openDialog();
    expect(dialog.getAttribute("data-vex-change-password")).toBe("form");
    expect(within(dialog).getByText(copy.DIALOG_LINE)).toBeTruthy();
    expect(field(dialog, copy.CURRENT_LABEL).value).toBe("");
  });
});
