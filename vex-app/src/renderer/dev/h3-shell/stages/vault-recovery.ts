/**
 * The recovery code on the real screens before the shell (docs/design/
 * H3-DESKTOP.md section 4.26):
 *
 *   - `setup-recovery-code`           setup's master password step once the
 *                                     vault is sealed: "Save your recovery
 *                                     code", the code, Copy, the last group;
 *   - `unlock-recovery-code`          the lock screen with a code set up, after
 *                                     I forgot my password: "Use your recovery
 *                                     code";
 *   - `unlock-recovery-wrong`         a code typed that main does not take;
 *   - `unlock-recovery-new-password`  a code that opened the vault: "Choose a
 *                                     new master password", the new one typed
 *                                     with its meter, not yet confirmed.
 *
 * Each is reached as a person reaches it, by the screen's own keys. The
 * stand-in bridge answers with the fixed harness code; it holds no vault, no
 * key and no password, and its "opened" changes nothing.
 */

import type { Result } from "@shared/ipc/result.js";
import type { BiometricUnlockStatus } from "@shared/schemas/biometric-unlock.js";
import type { VaultRecoveryRecoverResult } from "@shared/schemas/vault-recovery.js";
import type { WizardState } from "@shared/schemas/wizard.js";
import { UnlockScreen } from "../../../features/secrets/UnlockScreen.js";
import { WizardShell } from "../../../features/wizard/WizardShell.js";
import { stageVexEnd } from "../../../components/onboarding/stage-vex.js";
import { ok, type BridgeAnswers } from "../bridge.js";
import { fixture, H3_HARNESS_MARK } from "../mark.js";
import { HARNESS_RECOVERY_CODE, settle, type, waitFor } from "../states/vault-recovery.js";
import { FIRST_RUN_ENV } from "./system-check.js";
import type { HarnessStage } from "./types.js";

const AT_PASSWORD: WizardState = fixture("stage.wizard.recovery", {
  schemaVersion: 2,
  currentStepId: "keystore",
  completedSteps: [],
  completed: false,
});

const TOUCH_OFF: BiometricUnlockStatus = {
  offered: true,
  kind: "touch_id",
  availability: "available",
  enabled: false,
  state: "off",
  notice: null,
};

/** Main's own sentence for a code that is not this vault's (`main/secrets/recovery/service.ts`). */
const WRONG_CODE = "That recovery code is not right. Check it and try again.";

/** A password typed into setup and the new-password screen; it clears setup's strength gate. */
const TYPED_PASSWORD = "Tidal-copper-lantern-84";

function wrongCode(): Promise<Result<VaultRecoveryRecoverResult>> {
  return Promise.resolve({
    ok: false,
    error: {
      code: "wallet.password_invalid",
      domain: "wallet",
      message: WRONG_CODE,
      retryable: true,
      userActionable: true,
      redacted: true,
      correlationId: H3_HARNESS_MARK,
    },
  });
}

function lockAnswers(opens: boolean): () => BridgeAnswers {
  return () => ({
    biometricUnlock: { status: () => ok(TOUCH_OFF) },
    vaultRecovery: {
      status: () => ok({ configured: true, lapsed: false }),
      recover: () => (opens ? ok({ mustSetNewPassword: true }) : wrongCode()),
    },
  });
}

const LOCK = '[data-vex-screen="unlock"]';

/** "I forgot my password", then the code typed and Open vault pressed (when given). */
async function useCode(code: string | null): Promise<void> {
  const forgot = await waitFor(
    () =>
      Array.from(document.querySelectorAll<HTMLButtonElement>(`${LOCK} .vex-unl__forgot`)).find(
        (button) => button.textContent?.trim().replace(/→$/, "") === "I forgot my password",
      ) ?? null,
    "I forgot my password, with a code set up",
  );
  forgot.click();
  const field = await waitFor(() => document.querySelector<HTMLInputElement>(`${LOCK} #vex-unlock-recovery-code`), "the code field");
  if (code === null) {
    await settle();
    return;
  }
  type(field, code);
  (await waitFor(() => document.querySelector<HTMLButtonElement>(`${LOCK} [data-vex-unlock-recovery-open]:not(:disabled)`), "Open vault")).click();
}

export const setupRecoveryCode: HarnessStage = {
  id: "setup-recovery-code",
  title: "Setup, step 1 of 7: Save your recovery code, once the vault is sealed",
  view: "wizard",
  Screen: WizardShell,
  ui: { wizardEntryMode: "setup" },
  answers: () => ({
    onboarding: {
      getWizardState: () => ok(AT_PASSWORD),
      getEnvState: () => ok(FIRST_RUN_ENV),
      keystoreSet: () => ok({ kind: "set" }),
    },
    secrets: { status: () => ok({ vaultConfigured: false, unlocked: false }) },
    vaultRecovery: {
      status: () => ok({ configured: false, lapsed: false }),
      create: () => ok({ code: HARNESS_RECOVERY_CODE }),
    },
  }),
  setup: stageVexEnd,
  ready: '[data-vex-screen="wizard"] [data-vex-wizard-recovery="show"] [data-vex-recovery-code]',
  afterMount: async () => {
    const field = (id: string): HTMLInputElement | null => document.querySelector<HTMLInputElement>(`#${id}`);
    type(await waitFor(() => field("vex-keystore-password"), "the password field"), TYPED_PASSWORD);
    type(await waitFor(() => field("vex-keystore-confirm"), "the confirm field"), TYPED_PASSWORD);
    (
      await waitFor(
        () => document.querySelector<HTMLButtonElement>('[data-vex-wizard-keystore="form"] button[type="submit"]:not(:disabled)'),
        "an enabled Save and continue",
      )
    ).click();
    await waitFor(() => document.querySelector('[data-vex-wizard-recovery="show"]'), "the recovery sheet");
    await settle();
  },
};

export const unlockRecoveryCode: HarnessStage = {
  id: "unlock-recovery-code",
  title: "The lock screen with a recovery code: Use your recovery code, after I forgot my password",
  view: "unlock",
  Screen: UnlockScreen,
  answers: lockAnswers(true),
  setup: stageVexEnd,
  ready: `${LOCK} [data-vex-unlock-recovery="code"]`,
  afterMount: () => useCode(null),
};

export const unlockRecoveryWrong: HarnessStage = {
  id: "unlock-recovery-wrong",
  title: "The lock screen with a recovery code: a code main does not take",
  view: "unlock",
  Screen: UnlockScreen,
  answers: lockAnswers(false),
  setup: stageVexEnd,
  ready: `${LOCK} [data-vex-unlock-alert="recovery"]`,
  afterMount: async () => {
    await useCode(HARNESS_RECOVERY_CODE);
    await waitFor(() => document.querySelector(`${LOCK} [data-vex-unlock-alert="recovery"]`), "the wrong-code line");
    await settle();
  },
};

export const unlockRecoveryNewPassword: HarnessStage = {
  id: "unlock-recovery-new-password",
  title: "The lock screen after a recovery code opened the vault: Choose a new master password",
  view: "unlock",
  Screen: UnlockScreen,
  answers: lockAnswers(true),
  setup: stageVexEnd,
  ready: `${LOCK} [data-vex-unlock-recovery="new-password"]`,
  afterMount: async () => {
    await useCode(HARNESS_RECOVERY_CODE);
    const field = await waitFor(
      () => document.querySelector<HTMLInputElement>(`${LOCK} [data-vex-unlock-recovery-new]`),
      "the new password field",
    );
    type(field, TYPED_PASSWORD);
    await settle();
    await settle();
  },
};
