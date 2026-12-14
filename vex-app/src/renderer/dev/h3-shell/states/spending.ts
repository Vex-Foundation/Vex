/**
 * STATES: SPENDING LIMITS FOR FULL ACCESS (owner decision, 2026-12-14;
 * docs/design/H3-DESKTOP.md section 4.27):
 *
 *   - `settings-spending`             Settings > Spending at the defaults,
 *                                     $100 / $500, $320 used today;
 *   - `settings-spending-paused`      the same with Pause all on;
 *   - `settings-spending-reauth`      Per trade raised to $250: main asks
 *                                     who is asking, and "Confirm it's you"
 *                                     is open, Touch ID started by itself
 *                                     and waiting on the finger;
 *   - `spending-full-access-confirm`  the new-session sheet with Full access
 *                                     chosen before the limits were ever
 *                                     confirmed: "Spending limits for Full
 *                                     access" over it;
 *   - `header-paused`                 a chat with Pause all on: the header's
 *                                     PAUSED · RESUME cell.
 *
 * The real `SettingsScreen`, `SessionCreator` and header through the shell.
 * Each dialog is reached as a person reaches it: the row's Edit key, the
 * amount typed and Save pressed; the sheet opened and Full access pressed.
 * The stand-in bridge answers a widening change without `reauth` the way main
 * does (`spend.reauth_required`, nothing written); it holds no password and
 * checks none.
 */

import type { Result } from "@shared/ipc/result.js";
import type { BiometricUnlockStatus } from "@shared/schemas/biometric-unlock.js";
import type { SpendLimitsView } from "@shared/schemas/spend-limits.js";
import type { UserMcpListDto } from "@shared/schemas/user-mcp.js";
import type { WizardState } from "@shared/schemas/wizard.js";
import { useUiStore } from "../../../stores/uiStore.js";
import type { BridgeAnswers } from "../bridge.js";
import { mergeAnswers, ok } from "../bridge.js";
import { baseAnswers, SPEND_LIMITS } from "../fixtures/base.js";
import { CHATS, chatById } from "../fixtures/sessions.js";
import { H3_HARNESS_MARK } from "../mark.js";
import { twoDayChat } from "./two-day-chat.js";
import type { HarnessState } from "./types.js";

const SET_UP: WizardState = {
  schemaVersion: 2,
  currentStepId: "review",
  completedSteps: ["keystore", "wallets", "apiKeys", "embedding", "agentCore", "provider"],
  completed: true,
};

const NO_MCP: UserMcpListDto = { servers: [], enabledCount: 0, maxEnabled: 10, maxServers: 5 };

/** Touch ID on and ready, so the re-auth dialog offers it beside the password. */
const TOUCH_ID_ON: BiometricUnlockStatus = {
  offered: true,
  kind: "touch_id",
  availability: "available",
  enabled: true,
  state: "ready",
  notice: null,
};

const PAUSED: SpendLimitsView = { ...SPEND_LIMITS, paused: true };
const NEVER_CONFIRMED: SpendLimitsView = { ...SPEND_LIMITS, confirmedAt: null, usedLast24hUsd: 0 };

/** Main's refusal of a widening change that came without `reauth`. */
function reauthRequired(): Promise<Result<SpendLimitsView>> {
  return Promise.resolve({
    ok: false,
    error: {
      code: "spend.reauth_required",
      domain: "settings",
      message: "Confirm it's you to let Vex spend more on its own.",
      retryable: false,
      userActionable: true,
      redacted: true,
      correlationId: H3_HARNESS_MARK,
    },
  });
}

function settingsAnswers(view: SpendLimitsView): () => BridgeAnswers {
  return () =>
    mergeAnswers(baseAnswers({ sessions: [...CHATS], pendingAll: [] }), {
      sessions: { get: ({ id }) => ok(chatById(id)) },
      system: { runtime: () => ok({ native: true }), runtimeStatus: () => ok({ seq: 1, phase: "ready" }) },
      settings: {
        listUserMcp: () => ok(NO_MCP),
        getSuperboardKey: () => ok({ kind: "missing" }),
        getSpendLimits: () => ok(view),
        // Lowering lands; anything sent without `reauth` that raises a limit
        // is refused the way main refuses it.
        updateSpendLimits: (input) => {
          const raises =
            input.perTradeUsd === null ||
            input.dailyUsd === null ||
            (view.perTradeUsd !== null && input.perTradeUsd > view.perTradeUsd) ||
            (view.dailyUsd !== null && input.dailyUsd > view.dailyUsd);
          if (raises && input.reauth === undefined) return reauthRequired();
          // A touch waits on a finger the harness does not have: held open,
          // the way the dialog looks while the system's sheet is up.
          if (input.reauth?.kind === "biometric") return new Promise<Result<SpendLimitsView>>(() => undefined);
          return ok({ ...view, perTradeUsd: input.perTradeUsd, dailyUsd: input.dailyUsd, revision: view.revision + 1 });
        },
      },
      onboarding: { getWizardState: () => ok(SET_UP) },
      biometricUnlock: { status: () => ok(TOUCH_ID_ON) },
    });
}

const settingsUi = {
  activeSessionId: null,
  shellRoute: { kind: "settings", origin: null, section: "spending" },
} as const;

const PAGE = '[data-vex-area="shell-screen"]';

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
  throw new Error(`spending state: ${what} never appeared`);
}

/** Type into a field as the keyboard does, so React hears it. */
function type(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

export const settingsSpending: HarnessState = {
  id: "settings-spending",
  title: "Settings > Spending: $100 per trade, $500 per day, $320 used today",
  answers: settingsAnswers(SPEND_LIMITS),
  ui: settingsUi,
  ready: `${PAGE} [data-vex-settings-spending="running"] [data-vex-spend-meter]`,
};

export const settingsSpendingPaused: HarnessState = {
  id: "settings-spending-paused",
  title: "Settings > Spending: Pause all on",
  answers: settingsAnswers(PAUSED),
  ui: settingsUi,
  ready: `${PAGE} [data-vex-settings-spending="paused"]`,
};

export const settingsSpendingReauth: HarnessState = {
  id: "settings-spending-reauth",
  title: "Settings > Spending: Per trade raised to $250, Confirm it's you",
  answers: settingsAnswers(SPEND_LIMITS),
  ui: settingsUi,
  ready: '[data-vex-spend-reauth="busy"] [data-vex-spend-reauth-touch]',
  afterMount: async () => {
    (await waitFor(() => document.querySelector<HTMLElement>(`${PAGE} [data-vex-spend-edit-key="perTrade"]`), "the Per trade Edit key")).click();
    const dialog = await waitFor(() => document.querySelector<HTMLElement>('[data-vex-spend-edit="perTrade"]'), "the edit dialog");
    type(await waitFor(() => dialog.querySelector<HTMLInputElement>("[data-vex-spend-amount-input]"), "the amount"), "250");
    await settle();
    (await waitFor(() => dialog.querySelector<HTMLElement>("[data-vex-spend-edit-save]:not(:disabled)"), "Save")).click();
    await waitFor(() => document.querySelector('[data-vex-spend-reauth="busy"] [data-vex-spend-reauth-touch]'), "Confirm it's you, Touch ID waiting");
    await settle();
  },
};

export const spendingFullAccessConfirm: HarnessState = {
  id: "spending-full-access-confirm",
  title: "New session: Full access chosen before the limits were confirmed",
  answers: () =>
    mergeAnswers(settingsAnswers(NEVER_CONFIRMED)(), {
      settings: { getSpendLimits: () => ok(NEVER_CONFIRMED) },
    }),
  ui: { activeSessionId: null, shellRoute: { kind: "none" } },
  ready: '[data-vex-spend-full-access="open"] [data-vex-spend-amount="daily"]',
  afterMount: async () => {
    useUiStore.getState().openCreateSession(null);
    const full = await waitFor(
      () => document.querySelector<HTMLInputElement>('input[name="permission"][value="full"]'),
      "the Full access choice",
    );
    full.click();
    await waitFor(() => document.querySelector('[data-vex-spend-full-access="open"]'), "the confirmation");
    await settle();
  },
};

export const headerPaused: HarnessState = {
  id: "header-paused",
  title: "A chat with Pause all on: PAUSED · RESUME in the header",
  answers: () =>
    mergeAnswers(twoDayChat.answers(), {
      settings: { getSpendLimits: () => ok(PAUSED) },
    }),
  ui: twoDayChat.ui,
  // The chat on screen AND the header's cell paused.
  ready: `body:has(${twoDayChat.ready}):has([data-vex-head-cell="pause"] [data-vex-spend-paused="true"])`,
};
