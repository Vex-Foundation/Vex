/**
 * STATES: SPENDING LIMITS FOR FULL ACCESS (owner decision, 2026-12-14;
 * docs/design/H3-DESKTOP.md section 4.27):
 *
 *   - `settings-spending`             Settings > Spending at the defaults,
 *                                     $100 / $500, $320 used today;
 *   - `settings-spending-paused`      the same with Pause all on;
 *   - `settings-spending-reauth`      Per trade raised to $250: main asks
 *                                     who is asking, and "Confirm it's you"
 *                                     is open, Touch ID started by itself and
 *                                     listening silently: the fingerprint
 *                                     cell after Show is the glyph's empty
 *                                     ground (a browser cannot draw the
 *                                     system's glyph), no Waiting key and no
 *                                     USE TOUCH ID in the foot;
 *   - `settings-spending-reauth-sheet` the same on Windows, where Windows
 *                                     Hello always shows its own prompt: the
 *                                     sheet's fallback, USE WINDOWS HELLO in
 *                                     the foot reading "Waiting for Windows
 *                                     Hello…" while the prompt is open;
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

/** Windows Hello on and ready: no silent glyph, the system's prompt instead. */
const HELLO_ON: BiometricUnlockStatus = { ...TOUCH_ID_ON, kind: "windows_hello" };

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

function settingsAnswers(view: SpendLimitsView, touch: BiometricUnlockStatus = TOUCH_ID_ON): () => BridgeAnswers {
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
          // the way the dialog looks while the glyph (or the system's
          // prompt) listens.
          if (input.reauth?.kind === "biometric") return new Promise<Result<SpendLimitsView>>(() => undefined);
          return ok({ ...view, perTradeUsd: input.perTradeUsd, dailyUsd: input.dailyUsd, revision: view.revision + 1 });
        },
      },
      onboarding: { getWizardState: () => ok(SET_UP) },
      // The silent glyph's move and stop: nothing to answer but that they happened.
      biometricUnlock: { status: () => ok(touch), moveEmbedded: () => ok({}), cancelEmbedded: () => ok({}) },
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

/** Per trade's Edit key, 250 typed, Save pressed: main asks who is asking. */
async function raisePerTrade(): Promise<void> {
  (await waitFor(() => document.querySelector<HTMLElement>(`${PAGE} [data-vex-spend-edit-key="perTrade"]`), "the Per trade Edit key")).click();
  const dialog = await waitFor(() => document.querySelector<HTMLElement>('[data-vex-spend-edit="perTrade"]'), "the edit dialog");
  type(await waitFor(() => dialog.querySelector<HTMLInputElement>("[data-vex-spend-amount-input]"), "the amount"), "250");
  await settle();
  (await waitFor(() => dialog.querySelector<HTMLElement>("[data-vex-spend-edit-save]:not(:disabled)"), "Save")).click();
}

const LISTENING = '[data-vex-spend-reauth="open"] [data-vex-spend-reauth-glyph="listening"]';
const SHEET_WAITING = '[data-vex-spend-reauth="busy"] [data-vex-spend-reauth-touch]';

export const settingsSpendingReauth: HarnessState = {
  id: "settings-spending-reauth",
  title: "Settings > Spending: Per trade raised to $250, Confirm it's you, Touch ID listening silently",
  answers: settingsAnswers(SPEND_LIMITS),
  ui: settingsUi,
  ready: LISTENING,
  afterMount: async () => {
    await raisePerTrade();
    await waitFor(() => document.querySelector(LISTENING), "Confirm it's you, Touch ID listening silently");
    await settle();
  },
};

export const settingsSpendingReauthSheet: HarnessState = {
  id: "settings-spending-reauth-sheet",
  title: "Settings > Spending: Per trade raised to $250, Confirm it's you, Windows Hello's own prompt open",
  answers: settingsAnswers(SPEND_LIMITS, HELLO_ON),
  ui: settingsUi,
  ready: SHEET_WAITING,
  afterMount: async () => {
    await raisePerTrade();
    await waitFor(() => document.querySelector(SHEET_WAITING), "Confirm it's you, Windows Hello waiting");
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
