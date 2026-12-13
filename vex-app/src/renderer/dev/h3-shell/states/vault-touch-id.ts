/**
 * STATES: VAULT, UNLOCK WITH TOUCH ID - Settings > Vault with the Touch ID
 * row above Lock Vex (docs/design/H3-DESKTOP.md section 4.24), with no chat
 * selected:
 *
 *   - `vault-touch-off`      offered on this Mac, turned off;
 *   - `vault-touch-ask`      the switch pressed: the master password asked
 *                            for under the row, Turn on Touch ID held until
 *                            it is long enough;
 *   - `vault-touch-on`       turned on;
 *   - `vault-touch-dev`      a dev build without the addon: held, "Available
 *                            in the installed app";
 *   - `vault-touch-changed`  switched itself off after the fingerprints
 *                            changed, with the notice.
 *
 * The real `SettingsScreen` through `ShellScreens`. The status is words from
 * main; the harness never holds a password, a key or a seal, and its
 * enable answers "cancelled" so a press shows the not-turned-on line.
 */

import type { BridgeAnswers } from "../bridge.js";
import { mergeAnswers, ok } from "../bridge.js";
import { baseAnswers } from "../fixtures/base.js";
import { CHATS, chatById } from "../fixtures/sessions.js";
import type { BiometricUnlockStatus } from "@shared/schemas/biometric-unlock.js";
import type { UserMcpListDto } from "@shared/schemas/user-mcp.js";
import type { WizardState } from "@shared/schemas/wizard.js";
import type { HarnessState } from "./types.js";

const SET_UP: WizardState = {
  schemaVersion: 2,
  currentStepId: "review",
  completedSteps: ["keystore", "wallets", "apiKeys", "embedding", "agentCore", "provider"],
  completed: true,
};

const NO_MCP: UserMcpListDto = { servers: [], enabledCount: 0, maxEnabled: 10, maxServers: 5 };

const OFF: BiometricUnlockStatus = {
  offered: true,
  kind: "touch_id",
  availability: "available",
  enabled: false,
  state: "off",
  notice: null,
};

const ROW = '[data-vex-area="shell-screen"] [data-vex-settings-biometric]';

function answers(status: BiometricUnlockStatus): () => BridgeAnswers {
  return () =>
    mergeAnswers(baseAnswers({ sessions: [...CHATS], pendingAll: [] }), {
      sessions: { get: ({ id }) => ok(chatById(id)) },
      system: { runtime: () => ok({ native: true }), runtimeStatus: () => ok({ seq: 1, phase: "ready" }) },
      settings: { listUserMcp: () => ok(NO_MCP), getSuperboardKey: () => ok({ kind: "missing" }) },
      onboarding: { getWizardState: () => ok(SET_UP) },
      biometricUnlock: {
        status: () => ok(status),
        enable: () => ok({ outcome: "cancelled", status }),
        disable: () => ok({ status: { ...status, enabled: false, state: "off", notice: null } }),
      },
      vaultRecovery: { status: () => ok({ configured: true, lapsed: false }) },
    });
}

const ui = {
  activeSessionId: null,
  shellRoute: { kind: "settings", origin: null, section: "vault" },
} as const;

export const vaultTouchOff: HarnessState = {
  id: "vault-touch-off",
  title: "Settings > Vault: Unlock with Touch ID, off",
  answers: answers(OFF),
  ui,
  ready: `${ROW}[data-vex-settings-biometric="off"]`,
};

export const vaultTouchAsk: HarnessState = {
  id: "vault-touch-ask",
  title: "Settings > Vault: Unlock with Touch ID, the password asked for",
  answers: answers(OFF),
  ui,
  ready: `${ROW} [data-vex-settings-biometric-ask]`,
  afterMount: async () => {
    const pressed = await new Promise<Element>((resolve) => {
      const look = (): void => {
        const found = document.querySelector(`${ROW} [data-vex-settings-biometric-switch]`);
        if (found === null) requestAnimationFrame(look);
        else resolve(found);
      };
      look();
    });
    if (pressed instanceof HTMLElement) pressed.click();
  },
};

export const vaultTouchOn: HarnessState = {
  id: "vault-touch-on",
  title: "Settings > Vault: Unlock with Touch ID, on",
  answers: answers({ ...OFF, enabled: true, state: "ready" }),
  ui,
  ready: `${ROW}[data-vex-settings-biometric="on"]`,
};

export const vaultTouchDev: HarnessState = {
  id: "vault-touch-dev",
  title: "Settings > Vault: Unlock with Touch ID in a dev build, available in the installed app",
  answers: answers({ ...OFF, availability: "needs_installed_app" }),
  ui,
  ready: `${ROW}[data-vex-settings-biometric-availability="needs_installed_app"]`,
};

export const vaultTouchChanged: HarnessState = {
  id: "vault-touch-changed",
  title: "Settings > Vault: Unlock with Touch ID switched off after the fingerprints changed",
  answers: answers({ ...OFF, notice: "fingerprints_changed" }),
  ui,
  ready: `${ROW} [data-vex-settings-biometric-notice="fingerprints_changed"]`,
};
