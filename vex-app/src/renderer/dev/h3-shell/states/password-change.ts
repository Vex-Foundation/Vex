/**
 * STATES: CHANGE PASSWORD - Settings > Vault and its Change password dialog
 * (docs/design/H3-DESKTOP.md section 4.23), with no chat selected:
 *
 *   - `vault-password`           the Vault section: the Password row above Lock Vex;
 *   - `password-change`          the dialog open on its empty form;
 *   - `password-change-wrong`    the current password was wrong: its line under the field;
 *   - `password-change-refused`  main refused because an approval is waiting;
 *   - `password-change-done`     "Password changed", with Make a new backup.
 *
 * The real `SettingsScreen` through `ShellScreens`. Each dialog state is
 * reached as a person reaches it: the row's key, then the three fields typed
 * and the blue key pressed. The stand-in bridge answers the change with the
 * state's outcome; it holds no password and seals nothing. The new password
 * typed here passes setup's real strength gate (zxcvbn loads in the harness
 * as in the product).
 */

import type { Result } from "@shared/ipc/result.js";
import type { BiometricUnlockStatus } from "@shared/schemas/biometric-unlock.js";
import type { SecretsChangePasswordResult } from "@shared/schemas/secrets.js";
import type { UserMcpListDto } from "@shared/schemas/user-mcp.js";
import type { WizardState } from "@shared/schemas/wizard.js";
import type { BridgeAnswers } from "../bridge.js";
import { mergeAnswers, ok } from "../bridge.js";
import { baseAnswers } from "../fixtures/base.js";
import { CHATS, chatById } from "../fixtures/sessions.js";
import { H3_HARNESS_MARK } from "../mark.js";
import type { HarnessState } from "./types.js";

/** Set up end to end: every wizard step done. */
const SET_UP: WizardState = {
  schemaVersion: 2,
  currentStepId: "review",
  completedSteps: ["keystore", "wallets", "apiKeys", "embedding", "agentCore", "provider"],
  completed: true,
};

const NO_MCP: UserMcpListDto = { servers: [], enabledCount: 0, maxEnabled: 10, maxServers: 5 };

/** Main's own sentence for a waiting approval (`main/secrets/password-change.ts`). */
const APPROVAL_WAITING = "An approval is waiting for your answer. Approve or reject it, then change the password.";

/** Touch ID offered on this Mac and turned off, as most people will have it. */
const TOUCH_ID_OFF: BiometricUnlockStatus = {
  offered: true,
  kind: "touch_id",
  availability: "available",
  enabled: false,
  state: "off",
  notice: null,
};

type Outcome = "changed" | "wrong" | "refused";

function refusal(code: "wallet.password_invalid" | "secrets.change_busy", message: string): Promise<Result<SecretsChangePasswordResult>> {
  return Promise.resolve({
    ok: false,
    error: { code, domain: "wallet", message, retryable: true, userActionable: true, redacted: true, correlationId: H3_HARNESS_MARK },
  });
}

function answers(outcome: Outcome): () => BridgeAnswers {
  return () =>
    mergeAnswers(baseAnswers({ sessions: [...CHATS], pendingAll: [] }), {
      sessions: { get: ({ id }) => ok(chatById(id)) },
      system: { runtime: () => ok({ native: true }), runtimeStatus: () => ok({ seq: 1, phase: "ready" }) },
      settings: { listUserMcp: () => ok(NO_MCP), getSuperboardKey: () => ok({ kind: "missing" }) },
      onboarding: { getWizardState: () => ok(SET_UP) },
      biometricUnlock: { status: () => ok(TOUCH_ID_OFF) },
      vaultRecovery: { status: () => ok({ configured: true, lapsed: false }) },
      secrets: {
        changePassword: () => {
          if (outcome === "wrong") return refusal("wallet.password_invalid", "The current password is incorrect.");
          if (outcome === "refused") return refusal("secrets.change_busy", APPROVAL_WAITING);
          return ok({ changed: true });
        },
      },
    });
}

const ui = {
  activeSessionId: null,
  shellRoute: { kind: "settings", origin: null, section: "vault" },
} as const;

const PAGE = '[data-vex-area="shell-screen"]';
const DIALOG = "[data-vex-change-password]";

function settle(): Promise<void> {
  return new Promise<void>((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  });
}

async function waitFor<T>(find: () => T | null, what: string): Promise<T> {
  for (let i = 0; i < 600; i += 1) {
    const found = find();
    if (found !== null) return found;
    await settle();
  }
  throw new Error(`password-change state: ${what} never appeared`);
}

/** Type into a field as the keyboard does, so React and React Hook Form both hear it. */
function type(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

/** The row's key; settles once the dialog's form is up. */
async function openDialog(): Promise<HTMLElement> {
  (await waitFor(() => document.querySelector<HTMLElement>(`${PAGE} [data-vex-settings-password-key]`), "the Password row's key")).click();
  const dialog = await waitFor(() => document.querySelector<HTMLElement>(`${DIALOG}[data-vex-change-password="form"]`), "the dialog");
  await settle();
  return dialog;
}

/** The three fields typed, then the blue key once setup's gate lets it go. */
async function submit(dialog: HTMLElement): Promise<void> {
  const field = (name: string): HTMLInputElement | null =>
    dialog.querySelector<HTMLInputElement>(`[data-vex-change-password-${name}]`);
  const newPassword = "Tidal-copper-lantern-84";
  type(await waitFor(() => field("current"), "the current field"), "an-older-password");
  type(await waitFor(() => field("new"), "the new field"), newPassword);
  type(await waitFor(() => field("confirm"), "the confirm field"), newPassword);
  const key = await waitFor(
    () => dialog.querySelector<HTMLButtonElement>("[data-vex-change-password-submit]:not(:disabled)"),
    "an enabled Change password key",
  );
  key.click();
}

export const vaultPassword: HarnessState = {
  id: "vault-password",
  title: "Settings > Vault: the Password row above Lock Vex",
  answers: answers("changed"),
  ui,
  ready: `${PAGE} [data-vex-settings-password]`,
};

export const passwordChange: HarnessState = {
  id: "password-change",
  title: "Change password: the empty form",
  answers: answers("changed"),
  ui,
  ready: `${DIALOG}[data-vex-change-password="form"]`,
  afterMount: async () => {
    await openDialog();
  },
};

export const passwordChangeWrong: HarnessState = {
  id: "password-change-wrong",
  title: "Change password: the current password was wrong",
  answers: answers("wrong"),
  ui,
  ready: `${DIALOG} [data-vex-change-password-error="current"]`,
  afterMount: async () => {
    await submit(await openDialog());
    await waitFor(() => document.querySelector(`${DIALOG} [data-vex-change-password-error="current"]`), "the wrong-password line");
    await settle();
  },
};

export const passwordChangeRefused: HarnessState = {
  id: "password-change-refused",
  title: "Change password: refused while an approval waits",
  answers: answers("refused"),
  ui,
  ready: `${DIALOG} [data-vex-change-password-refusal]`,
  afterMount: async () => {
    await submit(await openDialog());
    await waitFor(() => document.querySelector(`${DIALOG} [data-vex-change-password-refusal]`), "main's refusal");
    await settle();
  },
};

export const passwordChangeDone: HarnessState = {
  id: "password-change-done",
  title: "Change password: Password changed",
  answers: answers("changed"),
  ui,
  ready: `${DIALOG}[data-vex-change-password="done"]`,
  afterMount: async () => {
    await submit(await openDialog());
    await waitFor(() => document.querySelector(`${DIALOG}[data-vex-change-password="done"]`), "Password changed");
    await settle();
  },
};
