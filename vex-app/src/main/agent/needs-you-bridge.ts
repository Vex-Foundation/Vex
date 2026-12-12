/**
 * "VEX NEEDS YOU" in main: the system notification and the app icon's count
 * (`notifications/needs-you-notifier.ts`), mounted with the other agent
 * bridges.
 *
 * WHAT IT READS. The very reads behind the in-app Needs you list, through the
 * functions its IPC handlers call: the approvals inbox
 * (`listPendingAllApprovals`), the sessions list (`listSessions`, for the
 * missions and whether an approval sits in a mission or a chat), the waiting
 * questions (`readPendingQuestions`) and the withdrawal check's last answer
 * (`needs-you-withdrawals.ts`, recorded from the read the app already makes).
 * `@shared/needs-you-entries.ts` turns them into entries by the list's own
 * rules. All local: no network call, and nothing about an item leaves the
 * device.
 *
 * WHEN IT READS. Once the engine database is ready, then on every signal that
 * something may have started or stopped waiting (the control-state, mission
 * and ask-user buses, a preference write, a new withdrawal answer), gathered
 * for `TRIGGER_DEBOUNCE_MS`, and every `POLL_MS` as the net for a missed
 * event and the clock for the expiry warning.
 *
 * A CLICK only opens: Vex comes forward and the renderer is told, by ids, which
 * item to open (`EV.system.openNeedsYou`), read again at the click so a
 * handled or expired item opens the Needs you page instead. Nothing is
 * approved, rejected or answered from here.
 */

import { app, BrowserWindow, nativeImage } from "electron";
import { EV } from "@shared/ipc/channels.js";
import { needsYouEntriesOf } from "@shared/needs-you-entries.js";
import { needsYouOpenEventSchema, type NeedsYouOpenItem } from "@shared/schemas/needs-you.js";
import { askUserBus } from "@vex-agent/engine/runtime/ask-user-bus.js";
import { controlStateBus } from "@vex-agent/engine/runtime/control-bus.js";
import { missionUpdateBus } from "@vex-agent/engine/runtime/mission-bus.js";
import { listPendingAllApprovals } from "../database/approvals-db.js";
import { whenEngineDbReady } from "../database/engine-db-readiness.js";
import { listSessions } from "../database/sessions-db.js";
import { readPendingQuestions } from "../ipc/ask-user.js";
import { log } from "../logger/index.js";
import { createAppBadge } from "../notifications/app-badge.js";
import { showBackgroundNotice } from "../notifications/background-notice.js";
import { bringVexForward, type BringForwardDeps } from "../notifications/bring-forward.js";
import { fileNeedsYouLedger, type NeedsYouLedgerStore } from "../notifications/needs-you-ledger.js";
import {
  createNeedsYouNotifier,
  type NeedsYouNotice,
  type NeedsYouNotifierSettings,
  type NeedsYouSnapshot,
} from "../notifications/needs-you-notifier.js";
import { knownWithdrawalNotices, onWithdrawalNoticesChanged } from "../notifications/needs-you-withdrawals.js";
import { preferencesStore } from "../preferences/store.js";
import { getMainWindow, openMainWindow } from "../windows/main-window-ref.js";

/** The safety net for a missed event, and the expiry warning's clock. */
export const POLL_MS = 30_000;

/** Signals arriving together read once. */
export const TRIGGER_DEBOUNCE_MS = 400;

export interface NeedsYouBridgeDeps extends BringForwardDeps {
  /** Resolves once the engine database answers; rejects when `signal` aborts. */
  readonly whenReady: (signal: AbortSignal) => Promise<void>;
  readonly read: () => Promise<NeedsYouSnapshot | null>;
  readonly settings: () => Promise<NeedsYouNotifierSettings>;
  readonly isFocused: () => boolean;
  readonly show: (notice: NeedsYouNotice) => void;
  readonly setBadge: (count: number) => void;
  readonly ledger: NeedsYouLedgerStore;
  /** Subscribe every signal that something may have changed; returns the teardown. */
  readonly subscribe: (changed: () => void) => () => void;
  readonly pollMs?: number;
}

/** Everything waiting, from the Needs you list's own reads; `null` when one failed. */
export async function readNeedsYouSnapshot(): Promise<NeedsYouSnapshot | null> {
  const approvals = await listPendingAllApprovals();
  if (!approvals.ok) return null;
  const sessions = await listSessions();
  if (!sessions.ok) return null;
  let questions: Awaited<ReturnType<typeof readPendingQuestions>>;
  try {
    questions = await readPendingQuestions();
  } catch (cause) {
    log.warn("[agent:needs-you-bridge] could not read the waiting questions", cause);
    return null;
  }
  return {
    entries: needsYouEntriesOf({
      approvals: approvals.data,
      sessions: sessions.data,
      questions: questions.requests,
      withdrawals: knownWithdrawalNotices(),
    }),
  };
}

/** A Vex window is focused and on screen: the in-app UI shows what waits. */
function vexIsFocused(): boolean {
  const focused = BrowserWindow.getFocusedWindow();
  return focused !== null && focused.isVisible() && !focused.isMinimized();
}

function subscribeSignals(changed: () => void): () => void {
  const offs = [
    controlStateBus.subscribe(() => changed()),
    missionUpdateBus.subscribe(() => changed()),
    askUserBus.subscribe(() => changed()),
    preferencesStore.subscribe(() => changed()),
    onWithdrawalNoticesChanged(changed),
  ];
  // A recreated main window takes the taskbar overlay again on Windows.
  const onWindow = (): void => changed();
  app.on("browser-window-created", onWindow);
  return () => {
    for (const off of offs) off();
    app.off("browser-window-created", onWindow);
  };
}

function defaultDeps(): NeedsYouBridgeDeps {
  const badge = createAppBadge({
    platform: process.platform,
    setBadgeCount: (count) => app.setBadgeCount(count),
    getWindow: getMainWindow,
    makeOverlay: (bitmap, size) => nativeImage.createFromBitmap(bitmap, size),
  });
  return {
    whenReady: (signal) => whenEngineDbReady({ signal }),
    read: readNeedsYouSnapshot,
    settings: async () => {
      const { notifications } = await preferencesStore.load();
      return { notify: notifications.needsYouOs, badge: notifications.needsYouBadge };
    },
    isFocused: vexIsFocused,
    show: (notice) => {
      showBackgroundNotice(notice);
    },
    setBadge: badge.set,
    ledger: fileNeedsYouLedger(() => app.getPath("userData")),
    subscribe: subscribeSignals,
    getWindow: getMainWindow,
    // Never an import of `main-window.ts`: see `setMainWindowOpener`.
    createWindow: openMainWindow,
  };
}

/**
 * Bring Vex forward on the item `key` names, read again now: still waiting,
 * its ids; handled or expired (or several were named), the Needs you page.
 */
export async function openNeedsYouFromNotice(
  key: string | null,
  deps: Pick<NeedsYouBridgeDeps, "read" | "getWindow" | "createWindow">,
): Promise<void> {
  let item: NeedsYouOpenItem | null = null;
  if (key !== null) {
    const snapshot = await deps.read();
    const entry = snapshot?.entries.find((candidate) => candidate.key === key);
    if (entry !== undefined) {
      item = {
        kind: entry.kind,
        sessionId: entry.sessionId,
        projectId: entry.projectId,
        approvalId: entry.approvalId,
      };
    }
  }
  await bringVexForward(deps, EV.system.openNeedsYou, needsYouOpenEventSchema.parse({ item }));
}

/** Mount the notifier. Returns the teardown the caller pushes into its cleanup. */
export function setupNeedsYouBridge(given?: NeedsYouBridgeDeps): () => void {
  const deps = given ?? defaultDeps();
  const pollMs = deps.pollMs ?? POLL_MS;
  const notifier = createNeedsYouNotifier({
    read: deps.read,
    settings: deps.settings,
    isFocused: deps.isFocused,
    show: deps.show,
    setBadge: deps.setBadge,
    ledger: deps.ledger,
    open: (key) => {
      void openNeedsYouFromNotice(key, deps).catch((cause: unknown) => {
        log.warn("[agent:needs-you-bridge] could not open Needs you", cause);
      });
    },
    onError: (cause) => {
      log.warn("[agent:needs-you-bridge] refresh failed", cause);
    },
  });

  const stop = new AbortController();
  let debounce: ReturnType<typeof setTimeout> | null = null;
  let poll: ReturnType<typeof setInterval> | null = null;
  let unsubscribe: (() => void) | null = null;

  const changed = (): void => {
    if (stop.signal.aborted || debounce !== null) return;
    debounce = setTimeout(() => {
      debounce = null;
      void notifier.refresh();
    }, TRIGGER_DEBOUNCE_MS);
  };

  void deps.whenReady(stop.signal).then(
    () => {
      if (stop.signal.aborted) return;
      unsubscribe = deps.subscribe(changed);
      poll = setInterval(() => void notifier.refresh(), pollMs);
      void notifier.refresh();
    },
    (cause: unknown) => {
      if (!stop.signal.aborted) log.warn("[agent:needs-you-bridge] the database never became ready", cause);
    },
  );

  return () => {
    stop.abort();
    if (debounce !== null) clearTimeout(debounce);
    if (poll !== null) clearInterval(poll);
    unsubscribe?.();
    notifier.dispose();
  };
}
