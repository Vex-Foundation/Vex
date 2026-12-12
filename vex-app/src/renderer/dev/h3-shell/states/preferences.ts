/**
 * STATES: PREFERENCES - Settings > Preferences with the "Vex needs you"
 * switches (docs/design/H3-DESKTOP.md section 4.22), with no chat selected:
 *
 *   - `preferences-notify`          both switches on, the default, and the OS
 *                                   reporting no refusal (a Mac, so the help
 *                                   names where to look if none appear);
 *   - `preferences-notify-blocked`  Windows refused Vex's last notification:
 *                                   the line under the switch says so, and
 *                                   where to allow them.
 *
 * The real `SettingsScreen` through `ShellScreens`. Besides the base answers
 * the page reads the nav's status words (the Superboard key, the user's MCP
 * servers, the runtime mode, the wizard state), main's notification
 * preferences and the OS status; each is answered here, so a capture holds no
 * unanswered read.
 */

import { defaultPreferences, type NotificationStatus } from "@shared/schemas/preferences.js";
import type { UserMcpListDto } from "@shared/schemas/user-mcp.js";
import type { WizardState } from "@shared/schemas/wizard.js";
import type { BridgeAnswers } from "../bridge.js";
import { mergeAnswers, ok } from "../bridge.js";
import { baseAnswers } from "../fixtures/base.js";
import { CHATS, chatById } from "../fixtures/sessions.js";
import type { HarnessState } from "./types.js";

const SET_UP: WizardState = {
  schemaVersion: 2,
  currentStepId: "review",
  completedSteps: ["keystore", "wallets", "apiKeys", "embedding", "agentCore", "provider"],
  completed: true,
};

const NO_MCP: UserMcpListDto = { servers: [], enabledCount: 0, maxEnabled: 10, maxServers: 5 };

const READY = '[data-vex-area="shell-screen"] [data-vex-settings-preferences]';

function answers(status: NotificationStatus): () => BridgeAnswers {
  return () =>
    mergeAnswers(baseAnswers({ sessions: [...CHATS], pendingAll: [] }), {
      sessions: { get: ({ id }) => ok(chatById(id)) },
      system: { runtime: () => ok({ native: true }), runtimeStatus: () => ok({ seq: 1, phase: "ready" }) },
      settings: {
        listUserMcp: () => ok(NO_MCP),
        getSuperboardKey: () => ok({ kind: "missing" }),
        getPreferences: () => ok(defaultPreferences),
        getNotificationStatus: () => ok(status),
      },
      onboarding: { getWizardState: () => ok(SET_UP) },
    });
}

const ui = {
  activeSessionId: null,
  shellRoute: { kind: "settings", origin: null, section: null },
} as const;

export const preferencesNotify: HarnessState = {
  id: "preferences-notify",
  title: "Settings > Preferences: Vex needs you and the app icon count, both on",
  answers: answers({ os: "available", platform: "mac" }),
  ui,
  ready: `${READY} [data-vex-settings-needs-you-badge]`,
};

export const preferencesNotifyBlocked: HarnessState = {
  id: "preferences-notify-blocked",
  title: "Settings > Preferences: the OS blocks Vex's notifications",
  answers: answers({ os: "blocked", platform: "windows" }),
  ui,
  ready: `${READY} [data-vex-settings-notify-os="blocked"]`,
};
