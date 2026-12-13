/**
 * STATES: PREFERENCES - Settings > Preferences drawn calm (docs/design/
 * H3-DESKTOP.md section 4.23) with its "Vex needs you" switches (section
 * 4.22), with no chat selected:
 *
 *   - `preferences-notify`          every switch on, the default, and the OS
 *                                   reporting no refusal (a Mac, so the More
 *                                   words name where to look if none appear);
 *   - `preferences-notify-blocked`  Windows refused Vex's last notification:
 *                                   the line under When Vex needs you says
 *                                   so, and where to allow them;
 *   - `preferences-more`            every More key pressed: each row's full
 *                                   words open under it;
 *   - `preferences-off`             every switch off and Ctrl/Cmd+Enter
 *                                   chosen, so the off switches and the
 *                                   other radio are seen.
 *
 * The real `SettingsScreen` through `ShellScreens`. Besides the base answers
 * the page reads the nav's status words (the Superboard key, the user's MCP
 * servers, the runtime mode, the wizard state), main's notification
 * preferences and the OS status; each is answered here, so a capture holds no
 * unanswered read.
 */

import { defaultPreferences, type NotificationStatus, type Preferences } from "@shared/schemas/preferences.js";
import type { UserMcpListDto } from "@shared/schemas/user-mcp.js";
import type { WizardState } from "@shared/schemas/wizard.js";
import type { BridgeAnswers } from "../bridge.js";
import { mergeAnswers, ok } from "../bridge.js";
import { baseAnswers } from "../fixtures/base.js";
import { CHATS, chatById } from "../fixtures/sessions.js";
import { setSubmitKeyBehavior } from "../../../lib/composer-submission-policy.js";
import { useUiStore } from "../../../stores/uiStore.js";
import type { HarnessState } from "./types.js";

const SET_UP: WizardState = {
  schemaVersion: 2,
  currentStepId: "review",
  completedSteps: ["keystore", "wallets", "apiKeys", "embedding", "agentCore", "provider"],
  completed: true,
};

const NO_MCP: UserMcpListDto = { servers: [], enabledCount: 0, maxEnabled: 10, maxServers: 5 };

const READY = '[data-vex-area="shell-screen"] [data-vex-settings-preferences]';

function answers(status: NotificationStatus, preferences: Preferences = defaultPreferences): () => BridgeAnswers {
  return () =>
    mergeAnswers(baseAnswers({ sessions: [...CHATS], pendingAll: [] }), {
      sessions: { get: ({ id }) => ok(chatById(id)) },
      system: { runtime: () => ok({ native: true }), runtimeStatus: () => ok({ seq: 1, phase: "ready" }) },
      settings: {
        listUserMcp: () => ok(NO_MCP),
        getSuperboardKey: () => ok({ kind: "missing" }),
        getPreferences: () => ok(preferences),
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

/** Two frames: React commits a press before the next one is read. */
function settle(): Promise<void> {
  return new Promise<void>((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  });
}

export const preferencesMore: HarnessState = {
  id: "preferences-more",
  title: "Settings > Preferences: every More open",
  answers: answers({ os: "available", platform: "mac" }),
  ui,
  ready: `${READY} [data-vex-pref-more][aria-expanded="true"]`,
  afterMount: async () => {
    for (let i = 0; i < 200 && document.querySelector(`${READY} [data-vex-settings-needs-you-badge]`) === null; i += 1) {
      await settle();
    }
    for (const more of document.querySelectorAll<HTMLButtonElement>(`${READY} [data-vex-pref-more]`)) more.click();
    await settle();
  },
};

const ALL_OFF: Preferences = {
  ...defaultPreferences,
  notifications: {
    ...defaultPreferences.notifications,
    priceAlertsOs: false,
    walletActivityOs: false,
    needsYouOs: false,
    needsYouBadge: false,
  },
};

export const preferencesOff: HarnessState = {
  id: "preferences-off",
  title: "Settings > Preferences: every switch off, Ctrl/Cmd+Enter sends",
  answers: answers({ os: "available", platform: "mac" }, ALL_OFF),
  ui: { ...ui, vexOpenChat: false },
  prepare: () => {
    useUiStore.setState({ notificationsEnabled: false, terminalPasteWarning: false });
    setSubmitKeyBehavior("mod-enter");
  },
  ready: `${READY} [data-vex-settings-needs-you-badge] [role="switch"][aria-checked="false"]`,
};
