/**
 * THE STATE INDEX - every harness state by its `?state=` id, in the order the
 * parity spec captures them.
 *
 * `shell` is the bare install: the real shell over the base fixtures with no
 * chat and nothing waiting. It is what the harness renders without a
 * `?state=`, and the proof that the shell mounts on the stand-in bridge
 * alone. Every mockup moment is a state of its own below it.
 */

import { baseAnswers } from "../fixtures/base.js";
import { accountPicture } from "./account-picture.js";
import { activity } from "./activity.js";
import { approvalKindsState } from "./approval-kinds.js";
import { askUser } from "./ask-user.js";
import { chatMarks } from "./chat-marks.js";
import { auditLog, auditLogEmpty, auditLogShow } from "./audit-log.js";
import { toolsMcp } from "./tools-mcp.js";
import { cloudLinkAsking, cloudLinkConnected, cloudLinkNone } from "./cloud-link.js";
import { CLOUD_CONTINUE_STATES } from "./cloud-continue.js";
import { CLOUD_SEND_STATES } from "./cloud-send.js";
import { board } from "./board.js";
import { filled } from "./filled.js";
import { howVexWorks } from "./how-vex-works.js";
import {
  lighterDesk,
  lighterDeskReview,
  lighterDeskTwoStep,
  lighterPnlCard,
  lighterRail,
  lighterRailNeeds,
  lighterRailScrolled,
  lighterZen,
  lighterZenAsk,
  lighterZenFolded,
} from "./lighter-desk.js";
import { marketHeatmap, marketHeatmapDetail, marketMoversDetail, marketOverview } from "./market-overview.js";
import { marketOverviewRefreshFailed } from "./market-overview-refresh-failed.js";
import { markets } from "./markets.js";
import { watchlistEmpty, watchlistFormOpen, watchlistTwo, watchlistWallets } from "./watchlist.js";
import { memory } from "./memory.js";
import { missionReady } from "./mission-ready.js";
import {
  pickerAnthropic,
  pickerChosenKey,
  pickerClosed,
  pickerKeys,
  pickerLevels,
  pickerOpen,
  pickerOwnProvider,
  pickerClaudeKey,
  pickerOwner,
  pickerOwnerScrolled,
  pickerOwnerMidscroll,
  pickerSignedOut,
  pickerUnset,
  pickerWelcome,
  pickerStaleKey,
} from "./model-picker.js";
import { modelsAddKey, modelsAddKeyAnthropic, modelsFallback, modelsKeys, modelsProviderSelect, modelsVex } from "./models.js";
import { needsElsewhere } from "./needs-elsewhere.js";
import { newChat } from "./new-chat.js";
import {
  passwordChange,
  passwordChangeDone,
  passwordChangeRefused,
  passwordChangeWrong,
  vaultPassword,
} from "./password-change.js";
import { personalize, personalizePicture } from "./personalize.js";
import { portfolio } from "./portfolio.js";
import { preferencesMore, preferencesNotify, preferencesNotifyBlocked, preferencesOff } from "./preferences.js";
import { settings } from "./settings.js";
import {
  headerPaused,
  settingsSpending,
  settingsSpendingPaused,
  settingsSpendingReauth,
  settingsSpendingReauthSheet,
  spendingFullAccessConfirm,
} from "./spending.js";
import { studioBandFiles, studioNeeds, studioProject, studioSplit } from "./studio.js";
import { swapWaiting } from "./swap-waiting.js";
import { thinking } from "./thinking.js";
import { thought } from "./thought.js";
import { twoDayChat } from "./two-day-chat.js";
import type { HarnessState } from "./types.js";
import {
  settingsRecoveryDialog,
  settingsRecoveryDialogCode,
  settingsRecoveryRowOff,
  settingsRecoveryRowOn,
} from "./vault-recovery.js";
import { vaultTouchAsk, vaultTouchChanged, vaultTouchDev, vaultTouchOff, vaultTouchOn } from "./vault-touch-id.js";

const shell: HarnessState = {
  id: "shell",
  title: "The bare install",
  answers: () => baseAnswers({ sessions: [], pendingAll: [] }),
  ui: { activeSessionId: null, shellRoute: { kind: "none" } },
  ready: '[data-vex-screen="appShell"]',
};

export const HARNESS_STATES: readonly HarnessState[] = [
  shell,
  newChat,
  accountPicture,
  // The Personalize Vex dialog: its picture row with no picture, and with one.
  personalize,
  personalizePicture,
  thinking,
  thought,
  swapWaiting,
  needsElsewhere,
  // The chats list's marks (section 1.4): the open chat and a background one
  // working, a decision waiting in another, and a reply nobody opened yet.
  chatMarks,
  approvalKindsState,
  askUser,
  filled,
  twoDayChat,
  missionReady,
  portfolio,
  activity,
  board,
  markets,
  // The calm Watchlist: two tokens, none, the follow form open, a wallet.
  watchlistTwo,
  watchlistEmpty,
  watchlistFormOpen,
  watchlistWallets,
  marketOverview,
  marketOverviewRefreshFailed,
  // The Heatmap tab on the scale's spread, and the token modal open on a tile.
  marketHeatmap,
  marketHeatmapDetail,
  // The token modal open on a mover row.
  marketMoversDetail,
  howVexWorks,
  studioProject,
  studioSplit,
  studioBandFiles,
  studioNeeds,
  // The Lighter desk (H3-DESKTOP.md section 4.9), beside its approved plates.
  lighterDesk,
  lighterDeskReview,
  lighterDeskTwoStep,
  lighterZen,
  lighterZenFolded,
  lighterZenAsk,
  lighterPnlCard,
  // The Lighter desk's calm rail (owner decision, 2026-12-13): all clear with
  // a long chat and its table, a decision waiting in NEEDS YOU, and read up
  // the chat with the jump to the latest message.
  lighterRail,
  lighterRailNeeds,
  lighterRailScrolled,
  // Settings > Records > Audit log (section 4.21): its rows, empty, and the
  // Show filter open.
  auditLog,
  auditLogEmpty,
  auditLogShow,
  // Settings > Tools (MCP): Add a server first, a connected server below.
  toolsMcp,
  cloudLinkNone,
  cloudLinkAsking,
  cloudLinkConnected,
  ...CLOUD_SEND_STATES,
  ...CLOUD_CONTINUE_STATES,
  // Settings > Vault's Unlock with Touch ID (section 4.24): off, the password
  // asked for, on, a dev build, and switched off after a fingerprint change.
  vaultTouchOff,
  vaultTouchAsk,
  vaultTouchOn,
  vaultTouchDev,
  vaultTouchChanged,
  // Settings > Models (H3-DESKTOP.md section 4.20): both sides, Add key, its
  // provider menu open, and Fallback on.
  modelsVex,
  modelsKeys,
  modelsAddKey,
  modelsProviderSelect,
  modelsAddKeyAnthropic,
  modelsFallback,
  // Settings > Vault's Password row and its Change password dialog (section
  // 4.23): empty, a wrong current password, refused while an approval waits,
  // and Password changed.
  vaultPassword,
  passwordChange,
  passwordChangeWrong,
  passwordChangeRefused,
  passwordChangeDone,
  // Settings > Vault's Recovery code row and its dialog (section 4.26): not
  // set up, set up, Make a new code's password page, and the code shown once.
  settingsRecoveryRowOff,
  settingsRecoveryRowOn,
  settingsRecoveryDialog,
  settingsRecoveryDialogCode,
  // The composer's model picker (section 1.8): closed, open, a model's
  // levels, own keys with what stands in for the default, and a default
  // key on an OpenAI-compatible provider; then the one list's lines to check
  // or add, Vex signed out, the welcome picking, a chat on another key, a
  // chat whose key went stale, a direct Anthropic key's own group, and the
  // owner's setup, opened, scrolled and scrolled mid-group.
  pickerClosed,
  pickerOpen,
  pickerLevels,
  pickerKeys,
  pickerOwnProvider,
  pickerUnset,
  pickerSignedOut,
  pickerWelcome,
  pickerChosenKey,
  pickerStaleKey,
  pickerAnthropic,
  pickerClaudeKey,
  pickerOwner,
  pickerOwnerScrolled,
  pickerOwnerMidscroll,
  // Settings > Preferences (sections 4.22 and 4.25): every switch on, the
  // line under When Vex needs you when the OS blocks Vex's notifications,
  // every More open, and every switch off with Ctrl/Cmd+Enter chosen.
  preferencesNotify,
  preferencesNotifyBlocked,
  preferencesMore,
  preferencesOff,
  // Spending limits for Full access (section 4.27, owner decision
  // 2026-12-14): Settings > Spending at the defaults, paused, and Confirm
  // it's you after raising Per trade; the first Full-access confirmation
  // over the new-session sheet; and the header's PAUSED · RESUME cell.
  settingsSpending,
  settingsSpendingPaused,
  settingsSpendingReauth,
  settingsSpendingReauthSheet,
  spendingFullAccessConfirm,
  headerPaused,
  // Harness-only below: their reads are not stood in, so the parity spec
  // does not capture them (`HARNESS_ONLY` in e2e/h3-parity.spec.ts).
  settings,
  memory,
];

export const DEFAULT_STATE = shell;

export function stateById(id: string | null): HarnessState | null {
  if (id === null) return DEFAULT_STATE;
  return HARNESS_STATES.find((state) => state.id === id) ?? null;
}
