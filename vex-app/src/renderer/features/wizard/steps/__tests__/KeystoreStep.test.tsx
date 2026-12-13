/**
 * KeystoreStep - renders the password form, validates it, calls the
 * keystoreSet IPC on submit, and surfaces the skip-badge when the
 * env already has VEX_KEYSTORE_PASSWORD. Mocks the API hooks layer
 * so we never touch a real IPC bridge. Uses fireEvent (no
 * user-event dep is currently installed in vex-app).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import {
  QueryClient,
  QueryClientProvider,
  type UseMutationResult,
  type UseQueryResult,
} from "@tanstack/react-query";
import type { JSX } from "react";
import type { Result } from "@shared/ipc/result.js";
import type { EnvState } from "@shared/schemas/onboarding.js";
import type {
  KeystoreSetInput,
  KeystoreSetResult,
  SetWizardStateInput,
  WizardState,
  WizardStepId,
} from "@shared/schemas/wizard.js";
import type { PasswordStrengthState } from "../keystore/useMasterPasswordStrength.js";
import type {
  VaultRecoveryCreateInput,
  VaultRecoveryCreateResult,
  VaultRecoveryStatus,
} from "@shared/schemas/vault-recovery.js";

const RECOVERY_CODE = "VEXR-ABCDE-FGHJK-MNPQR-STVWX-YZ234-Y0Z1A";
const mockRecoveryStatus = vi.fn<() => Promise<Result<VaultRecoveryStatus>>>();
const mockRecoveryCreate = vi.fn<(input: VaultRecoveryCreateInput) => Promise<Result<VaultRecoveryCreateResult>>>();

const mockUseEnvState = vi.fn();
const mockKeystoreMutate = vi.fn();
const mockSetWizardMutate = vi.fn();
const mockOnAdvance = vi.fn();
// Real zxcvbn behavior is covered by
// `keystore/__tests__/useMasterPasswordStrength.test.ts`. This suite mocks
// the hook so submit-wiring tests are deterministic and independent of
// dictionary-scoring nuances; default is a strength that always meets the
// gate so existing form-flow tests only exercise the length/confirm rules.
const mockUseMasterPasswordStrength =
  vi.fn<(password: string) => PasswordStrengthState>();

vi.mock("../../../../lib/api/onboarding.js", () => ({
  useEnvState: () => mockUseEnvState(),
}));

vi.mock("../keystore/useMasterPasswordStrength.js", () => ({
  useMasterPasswordStrength: (password: string) =>
    mockUseMasterPasswordStrength(password),
  MIN_ACCEPTABLE_SCORE: 3,
}));

vi.mock("../../../../lib/api/wizard.js", async () => {
  const actual =
    await vi.importActual<typeof import("../../../../lib/api/wizard.js")>(
      "../../../../lib/api/wizard.js"
    );
  const { makeMockUseStepAdvance } = await import("../../__tests__/useStepAdvance-mock.js");
  return {
    ...actual,
    useKeystoreSet: () =>
      ({
        mutateAsync: (input: KeystoreSetInput) => mockKeystoreMutate(input),
        isPending: false,
      }) as unknown as UseMutationResult<
        Result<KeystoreSetResult>,
        Error,
        KeystoreSetInput
      >,
    useSetWizardState: () =>
      ({
        mutateAsync: (input: SetWizardStateInput) => mockSetWizardMutate(input),
        isPending: false,
      }) as unknown as UseMutationResult<
        Result<WizardState>,
        Error,
        SetWizardStateInput
      >,
    useStepAdvance: makeMockUseStepAdvance(mockSetWizardMutate),
  };
});

const { KeystoreStep } = await import("../KeystoreStep.js");

function renderStep(
  completedSteps: ReadonlyArray<WizardStepId> = [],
  flowMode: "first-pass" | "back-edit" = "first-pass",
): ReturnType<typeof render> {
  const qc = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0, staleTime: 0 },
      mutations: { retry: false },
    },
  });
  return render(
    <QueryClientProvider client={qc}>
      <KeystoreStep completedSteps={completedSteps} onAdvance={mockOnAdvance} flowMode={flowMode} />
    </QueryClientProvider>
  );
}

function envQueryFor(hasKeystorePassword: boolean): UseQueryResult<Result<EnvState>> {
  return {
    data: {
      ok: true,
      data: {
        hasKeystorePassword,
        hasJupiterApiKey: false,
        embeddings: { configured: false, reachable: false, baseUrlRedacted: null },
        walletStatus: { evm: "missing", solana: "missing" },
        setupCompleteFlag: false,
      },
    },
    isLoading: false,
    isError: false,
    isSuccess: true,
  } as UseQueryResult<Result<EnvState>>;
}

function fillPasswords(
  container: ReturnType<typeof render>,
  password: string,
  confirm: string
): { passwordInput: HTMLInputElement; confirmInput: HTMLInputElement } {
  const passwordInput = container.getByLabelText(
    /Master password/i
  ) as HTMLInputElement;
  const confirmInput = container.getByLabelText(
    /Confirm password/i
  ) as HTMLInputElement;
  fireEvent.input(passwordInput, { target: { value: password } });
  fireEvent.input(confirmInput, { target: { value: confirm } });
  return { passwordInput, confirmInput };
}

function strongStrength(): PasswordStrengthState {
  return {
    ready: true,
    score: 4,
    label: "strong",
    warning: null,
    suggestions: [],
    meetsMinimumScore: true,
  };
}

beforeEach(() => {
  mockUseEnvState.mockReset();
  mockKeystoreMutate.mockReset();
  mockSetWizardMutate.mockReset();
  mockOnAdvance.mockReset();
  mockUseMasterPasswordStrength.mockReset();
  // Default: strength always meets the gate, so existing form-flow tests
  // exercise only the length/confirm rules. Tests for the score gate itself
  // override this per-case.
  mockUseMasterPasswordStrength.mockReturnValue(strongStrength());
  // Default: this install already has a recovery code, so the form flows
  // below advance as they always did; the recovery tests turn it off.
  mockRecoveryStatus.mockReset();
  mockRecoveryCreate.mockReset();
  mockRecoveryStatus.mockResolvedValue({ ok: true, data: { configured: true, lapsed: false } });
  mockRecoveryCreate.mockResolvedValue({ ok: true, data: { code: RECOVERY_CODE } });
  Object.defineProperty(window, "vex", {
    configurable: true,
    value: { vaultRecovery: { status: mockRecoveryStatus, create: mockRecoveryCreate } },
  });
});

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, "vex");
});

describe("KeystoreStep", () => {
  it("renders the password form when hasKeystorePassword is false", () => {
    mockUseEnvState.mockReturnValue(envQueryFor(false));
    const { getByLabelText, queryByText } = renderStep();
    expect(getByLabelText(/Master password/i)).toBeTruthy();
    expect(getByLabelText(/Confirm password/i)).toBeTruthy();
    expect(queryByText(/already configured/i)).toBeNull();
  });

  it("renders the skip badge when hasKeystorePassword is true", async () => {
    mockUseEnvState.mockReturnValue(envQueryFor(true));
    const { findByText } = renderStep();
    await findByText(/already configured/i);
  });

  it("rejects passwords shorter than 10 chars with a validation error", async () => {
    mockUseEnvState.mockReturnValue(envQueryFor(false));
    const view = renderStep();
    fillPasswords(view, "short", "short");
    fireEvent.click(view.getByRole("button", { name: /Save and continue/i }));
    await view.findByText(/at least 10 characters/i);
    expect(mockKeystoreMutate).not.toHaveBeenCalled();
  });

  it("in Settings, holds Save changes in the Save band while the form is clean, and frees it for a strong password", () => {
    mockUseEnvState.mockReturnValue(envQueryFor(false));
    mockUseMasterPasswordStrength.mockReturnValue(strongStrength());
    const view = renderStep([], "back-edit");
    const save = view.getByRole("button", { name: "Save changes" }) as HTMLButtonElement;
    // Cloud's SaveFooter: the key is the band's end cell, held (never blue) while clean.
    expect(save.closest("[data-vex-save-band]")).not.toBeNull();
    expect(save.disabled).toBe(true);
    fillPasswords(view, "correct-horse-battery", "correct-horse-battery");
    expect(save.disabled).toBe(false);
  });

  it("disables submit while the password is under the length floor, even with a strong score", () => {
    mockUseEnvState.mockReturnValue(envQueryFor(false));
    mockUseMasterPasswordStrength.mockReturnValue(strongStrength());
    const view = renderStep();
    fillPasswords(view, "short", "short");
    const button = view.getByRole("button", {
      name: /Save and continue/i,
    }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
  });

  it("disables submit when length is met but the zxcvbn score is below the minimum", () => {
    mockUseEnvState.mockReturnValue(envQueryFor(false));
    mockUseMasterPasswordStrength.mockReturnValue({
      ready: true,
      score: 1,
      label: "weak",
      warning: "This is a commonly used password.",
      suggestions: ["Add more words that are less common."],
      meetsMinimumScore: false,
    });
    const view = renderStep();
    fillPasswords(view, "weak-password-but-long", "weak-password-but-long");
    const button = view.getByRole("button", {
      name: /Save and continue/i,
    }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);

    fireEvent.click(button);
    expect(mockKeystoreMutate).not.toHaveBeenCalled();
  });

  it("enables submit once BOTH the length floor and the zxcvbn score gate are met", async () => {
    mockUseEnvState.mockReturnValue(envQueryFor(false));
    mockKeystoreMutate.mockResolvedValue({ ok: true, data: { kind: "set" } });
    mockSetWizardMutate.mockResolvedValue({
      ok: true,
      data: {
        schemaVersion: 1,
        currentStepId: "wallets",
        completedSteps: ["keystore"],
        completed: false,
      },
    });
    mockUseMasterPasswordStrength.mockReturnValue(strongStrength());
    const view = renderStep();
    fillPasswords(
      view,
      "correct-horse-battery-staple-93!",
      "correct-horse-battery-staple-93!"
    );
    const button = view.getByRole("button", {
      name: /Save and continue/i,
    }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);

    fireEvent.click(button);
    await waitFor(() => {
      expect(mockKeystoreMutate).toHaveBeenCalledWith({
        password: "correct-horse-battery-staple-93!",
      });
    });
  });

  it("rejects mismatched confirm password", async () => {
    mockUseEnvState.mockReturnValue(envQueryFor(false));
    const view = renderStep();
    fillPasswords(view, "valid-password", "different-thing");
    fireEvent.click(view.getByRole("button", { name: /Save and continue/i }));
    await view.findByText(/do not match/i);
    expect(mockKeystoreMutate).not.toHaveBeenCalled();
  });

  it("calls keystoreSet then setWizardState then onAdvance on success", async () => {
    mockUseEnvState.mockReturnValue(envQueryFor(false));
    mockKeystoreMutate.mockResolvedValue({ ok: true, data: { kind: "set" } });
    mockSetWizardMutate.mockResolvedValue({
      ok: true,
      data: {
        schemaVersion: 1,
        currentStepId: "wallets",
        completedSteps: ["keystore"],
        completed: false,
      },
    });
    const view = renderStep();
    fillPasswords(view, "valid-password-12", "valid-password-12");
    fireEvent.click(view.getByRole("button", { name: /Save and continue/i }));

    await waitFor(() => {
      expect(mockKeystoreMutate).toHaveBeenCalledWith({
        password: "valid-password-12",
      });
    });
    await waitFor(() => {
      expect(mockSetWizardMutate).toHaveBeenCalledWith({
        currentStepId: "wallets",
        completedSteps: ["keystore"],
      });
    });
    await waitFor(() => {
      expect(mockOnAdvance).toHaveBeenCalledWith("wallets");
    });
  });

  it("clears the password input after a successful submit", async () => {
    mockUseEnvState.mockReturnValue(envQueryFor(false));
    mockKeystoreMutate.mockResolvedValue({ ok: true, data: { kind: "set" } });
    mockSetWizardMutate.mockResolvedValue({
      ok: true,
      data: {
        schemaVersion: 1,
        currentStepId: "wallets",
        completedSteps: ["keystore"],
        completed: false,
      },
    });
    const view = renderStep();
    const { passwordInput, confirmInput } = fillPasswords(
      view,
      "cleared-after-submit",
      "cleared-after-submit"
    );
    fireEvent.click(view.getByRole("button", { name: /Save and continue/i }));

    await waitFor(() => {
      expect(mockOnAdvance).toHaveBeenCalled();
    });
    expect(passwordInput.value).toBe("");
    expect(confirmInput.value).toBe("");
  });

  it("skip-badge Continue button calls setWizardState and onAdvance", async () => {
    mockUseEnvState.mockReturnValue(envQueryFor(true));
    mockSetWizardMutate.mockResolvedValue({
      ok: true,
      data: {
        schemaVersion: 1,
        currentStepId: "wallets",
        completedSteps: ["keystore"],
        completed: false,
      },
    });
    const view = renderStep();
    fireEvent.click(view.getByRole("button", { name: /Continue/i }));

    await waitFor(() => {
      expect(mockSetWizardMutate).toHaveBeenCalledWith({
        currentStepId: "wallets",
        completedSteps: ["keystore"],
      });
    });
    await waitFor(() => {
      expect(mockOnAdvance).toHaveBeenCalledWith("wallets");
    });
    expect(mockKeystoreMutate).not.toHaveBeenCalled();
  });

  describe("Save your recovery code", () => {
    function wizardAdvanced(): void {
      mockSetWizardMutate.mockResolvedValue({
        ok: true,
        data: { schemaVersion: 1, currentStepId: "wallets", completedSteps: ["keystore"], completed: false },
      });
    }

    async function submitNewVault(): Promise<ReturnType<typeof render>> {
      mockUseEnvState.mockReturnValue(envQueryFor(false));
      mockKeystoreMutate.mockResolvedValue({ ok: true, data: { kind: "set" } });
      mockRecoveryStatus.mockResolvedValue({ ok: true, data: { configured: false, lapsed: false } });
      wizardAdvanced();
      const view = renderStep();
      fillPasswords(view, "fresh-vault-password", "fresh-vault-password");
      fireEvent.click(view.getByRole("button", { name: /Save and continue/i }));
      await view.findByText("Save your recovery code");
      return view;
    }

    it("makes a code with the password just set and shows it once the vault is sealed", async () => {
      const view = await submitNewVault();
      expect(mockRecoveryCreate).toHaveBeenCalledWith({ password: "fresh-vault-password" });
      expect(mockKeystoreMutate.mock.invocationCallOrder[0]).toBeLessThan(
        mockRecoveryCreate.mock.invocationCallOrder[0] ?? 0,
      );
      expect(view.container.querySelector("[data-vex-wizard-keystore='recovery']")).not.toBeNull();
      expect(view.container.querySelector("[data-vex-recovery-code]")?.textContent).toContain(RECOVERY_CODE);
      expect(
        view.getByText(
          "If you forget your master password, this code opens your vault. Anyone with this code and this computer can open it too. Write it down and keep it offline.",
        ),
      ).toBeTruthy();
      expect(view.getByRole("button", { name: "Copy" })).toBeTruthy();
      // No password field is left on the page, and none holds a value.
      expect(view.container.querySelector("input[type='password']")).toBeNull();
      expect(view.container.innerHTML).not.toContain("fresh-vault-password");
      expect(mockOnAdvance).not.toHaveBeenCalled();
    });

    it("continues only once the last group is typed back", async () => {
      const view = await submitNewVault();
      const next = view.getByRole("button", { name: "I saved it, continue" });
      expect(next).toHaveProperty("disabled", true);
      const confirm = view.getByLabelText("Type the last group to confirm you saved it");
      fireEvent.change(confirm, { target: { value: "ABCDE" } });
      expect(view.getByText("That is not the last group of your code.")).toBeTruthy();
      expect(next).toHaveProperty("disabled", true);
      // Any case, the Crockford look-alikes: o for 0, l for 1.
      fireEvent.change(confirm, { target: { value: "yozla" } });
      await waitFor(() => {
        expect(next).toHaveProperty("disabled", false);
      });
      fireEvent.click(next);
      await waitFor(() => {
        expect(mockOnAdvance).toHaveBeenCalledWith("wallets");
      });
    });

    it("Skip for now advances without the confirm and says what skipping means", async () => {
      const view = await submitNewVault();
      expect(
        view.getByText(
          "Without a recovery code, a forgotten password means setting up a new vault. You can make one later in Settings > Vault.",
        ),
      ).toBeTruthy();
      fireEvent.click(view.getByRole("button", { name: "Skip for now" }));
      await waitFor(() => {
        expect(mockOnAdvance).toHaveBeenCalledWith("wallets");
      });
    });

    it("a code main cannot make leaves a sentence and a way on", async () => {
      mockRecoveryCreate.mockResolvedValue({
        ok: false,
        error: {
          code: "secrets.change_busy",
          domain: "wallet",
          message: "busy",
          retryable: true,
          userActionable: true,
          redacted: true,
          correlationId: "c1",
        },
      });
      mockUseEnvState.mockReturnValue(envQueryFor(false));
      mockKeystoreMutate.mockResolvedValue({ ok: true, data: { kind: "set" } });
      mockRecoveryStatus.mockResolvedValue({ ok: true, data: { configured: false, lapsed: false } });
      wizardAdvanced();
      const view = renderStep();
      fillPasswords(view, "fresh-vault-password", "fresh-vault-password");
      fireEvent.click(view.getByRole("button", { name: /Save and continue/i }));
      await view.findByText(/could not make a recovery code/);
      expect(view.queryByRole("button", { name: "Skip for now" })).toBeNull();
      fireEvent.click(view.getByRole("button", { name: "Continue" }));
      await waitFor(() => {
        expect(mockOnAdvance).toHaveBeenCalledWith("wallets");
      });
    });

    it("an install that already has a code goes straight on", async () => {
      mockUseEnvState.mockReturnValue(envQueryFor(false));
      mockKeystoreMutate.mockResolvedValue({ ok: true, data: { kind: "unchanged" } });
      wizardAdvanced();
      const view = renderStep();
      fillPasswords(view, "fresh-vault-password", "fresh-vault-password");
      fireEvent.click(view.getByRole("button", { name: /Save and continue/i }));
      await waitFor(() => {
        expect(mockOnAdvance).toHaveBeenCalledWith("wallets");
      });
      expect(mockRecoveryCreate).not.toHaveBeenCalled();
      expect(view.queryByText("Save your recovery code")).toBeNull();
    });
  });
});
