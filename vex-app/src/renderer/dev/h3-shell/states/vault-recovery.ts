/**
 * STATES: RECOVERY CODE - Settings > Vault's Recovery code row and its dialog
 * (docs/design/H3-DESKTOP.md section 4.26), with no chat selected:
 *
 *   - `settings-recovery-row-off`      no code: "Not set up", Create code;
 *   - `settings-recovery-row-on`       a code: "Set up", Make a new code;
 *   - `settings-recovery-dialog`       Make a new code pressed: the master
 *                                      password asked, the old code's warning;
 *   - `settings-recovery-dialog-code`  the password given: the code once, its
 *                                      Copy and the last group to type back.
 *
 * The real `SettingsScreen` through `ShellScreens`, each dialog state reached
 * as a person reaches it. The stand-in bridge answers with a fixed code in the
 * product's own format; it holds no password, derives nothing and seals
 * nothing.
 */

import type { BiometricUnlockStatus } from "@shared/schemas/biometric-unlock.js";
import type { UserMcpListDto } from "@shared/schemas/user-mcp.js";
import type { VaultRecoveryStatus } from "@shared/schemas/vault-recovery.js";
import type { WizardState } from "@shared/schemas/wizard.js";
import { recoveryCodeFromData } from "@shared/vault-recovery-code.js";
import type { BridgeAnswers } from "../bridge.js";
import { mergeAnswers, ok } from "../bridge.js";
import { baseAnswers } from "../fixtures/base.js";
import { CHATS, chatById } from "../fixtures/sessions.js";
import { fixture } from "../mark.js";
import type { HarnessState } from "./types.js";

/** The code every recovery capture shows: the product's format, made from fixed symbols. */
export const HARNESS_RECOVERY_CODE: string = fixture(
  "recovery.code",
  recoveryCodeFromData("7F3KQ2M9XDHC4PZW8NABR6TJE1"),
);

const SET_UP: WizardState = {
  schemaVersion: 2,
  currentStepId: "review",
  completedSteps: ["keystore", "wallets", "apiKeys", "embedding", "agentCore", "provider"],
  completed: true,
};

const NO_MCP: UserMcpListDto = { servers: [], enabledCount: 0, maxEnabled: 10, maxServers: 5 };

const TOUCH_ID_OFF: BiometricUnlockStatus = {
  offered: true,
  kind: "touch_id",
  availability: "available",
  enabled: false,
  state: "off",
  notice: null,
};

function answers(status: VaultRecoveryStatus): () => BridgeAnswers {
  return () =>
    mergeAnswers(baseAnswers({ sessions: [...CHATS], pendingAll: [] }), {
      sessions: { get: ({ id }) => ok(chatById(id)) },
      system: { runtime: () => ok({ native: true }), runtimeStatus: () => ok({ seq: 1, phase: "ready" }) },
      settings: { listUserMcp: () => ok(NO_MCP), getSuperboardKey: () => ok({ kind: "missing" }) },
      onboarding: { getWizardState: () => ok(SET_UP) },
      biometricUnlock: { status: () => ok(TOUCH_ID_OFF) },
      vaultRecovery: {
        status: () => ok(status),
        create: () => ok({ code: HARNESS_RECOVERY_CODE }),
      },
    });
}

const ui = {
  activeSessionId: null,
  shellRoute: { kind: "settings", origin: null, section: "vault" },
} as const;

const ROW = '[data-vex-area="shell-screen"] [data-vex-settings-recovery]';
const DIALOG = "[data-vex-recovery-dialog]";

export function settle(): Promise<void> {
  return new Promise<void>((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  });
}

export async function waitFor<T>(find: () => T | null, what: string): Promise<T> {
  for (let i = 0; i < 600; i += 1) {
    const found = find();
    if (found !== null) return found;
    await settle();
  }
  throw new Error(`recovery code: ${what} never appeared`);
}

/** Type into a field as the keyboard does, so React and React Hook Form both hear it. */
export function type(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

async function openDialog(): Promise<void> {
  (await waitFor(() => document.querySelector<HTMLElement>(`${ROW} [data-vex-settings-recovery-key]`), "the row's key")).click();
  await waitFor(() => document.querySelector(`${DIALOG}[data-vex-recovery-dialog="password"]`), "the dialog");
  await settle();
}

export const settingsRecoveryRowOff: HarnessState = {
  id: "settings-recovery-row-off",
  title: "Settings > Vault: the Recovery code row, not set up",
  answers: answers({ configured: false, lapsed: false }),
  ui,
  ready: `${ROW}[data-vex-settings-recovery="off"]`,
};

export const settingsRecoveryRowOn: HarnessState = {
  id: "settings-recovery-row-on",
  title: "Settings > Vault: the Recovery code row, set up",
  answers: answers({ configured: true, lapsed: false }),
  ui,
  ready: `${ROW}[data-vex-settings-recovery="on"]`,
};

export const settingsRecoveryDialog: HarnessState = {
  id: "settings-recovery-dialog",
  title: "Make a new recovery code: the master password, the old code's warning",
  answers: answers({ configured: true, lapsed: false }),
  ui,
  ready: `${DIALOG}[data-vex-recovery-dialog="password"] [data-vex-recovery-dialog-warning]`,
  afterMount: async () => {
    await waitFor(() => document.querySelector(`${ROW}[data-vex-settings-recovery="on"]`), "the set-up row");
    await openDialog();
  },
};

export const settingsRecoveryDialogCode: HarnessState = {
  id: "settings-recovery-dialog-code",
  title: "Create a recovery code: the code once, Copy, the last group to type back",
  answers: answers({ configured: false, lapsed: false }),
  ui,
  ready: `${DIALOG}[data-vex-recovery-dialog="code"] [data-vex-recovery-code]`,
  afterMount: async () => {
    await waitFor(() => document.querySelector(`${ROW}[data-vex-settings-recovery="off"]`), "the row");
    await openDialog();
    type(
      await waitFor(() => document.querySelector<HTMLInputElement>("[data-vex-recovery-dialog-password]"), "the password field"),
      "an-older-password",
    );
    (
      await waitFor(
        () => document.querySelector<HTMLButtonElement>("[data-vex-recovery-dialog-make]:not(:disabled)"),
        "an enabled Make code key",
      )
    ).click();
    await waitFor(() => document.querySelector(`${DIALOG}[data-vex-recovery-dialog="code"]`), "the code page");
    await settle();
  },
};
