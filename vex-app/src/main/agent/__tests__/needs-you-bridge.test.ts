/**
 * The "Vex needs you" bridge: main reads the same four sources as the in-app
 * Needs you list, a click opens the item it named (or the Needs you page when
 * that item is gone), and the bridge starts only once the database answers.
 * Electron's `app`, `BrowserWindow` and `nativeImage` are mocked, and so are
 * the database reads: no OS call and no database.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const reads = vi.hoisted(() => ({
  approvals: { ok: true, data: [] } as { ok: boolean; data: unknown[] },
  sessions: { ok: true, data: [] } as { ok: boolean; data: unknown[] },
  questions: { requests: [] } as { requests: unknown[] },
  questionsThrow: false,
}));

vi.mock("electron", () => ({
  app: { setBadgeCount: vi.fn(), getPath: () => "/nonexistent", on: vi.fn(), off: vi.fn() },
  BrowserWindow: { getFocusedWindow: () => null },
  nativeImage: { createFromBitmap: vi.fn(() => ({})) },
  Notification: { isSupported: () => false },
}));
vi.mock("../../logger/index.js", () => ({
  log: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock("../../database/approvals-db.js", () => ({
  listPendingAllApprovals: async () => reads.approvals,
}));
vi.mock("../../database/sessions-db.js", () => ({
  listSessions: async () => reads.sessions,
}));
vi.mock("../../ipc/ask-user.js", () => ({
  readPendingQuestions: async () => {
    if (reads.questionsThrow) throw new Error("database down");
    return reads.questions;
  },
}));

import { EV } from "@shared/ipc/channels.js";
import { needsYouOpenEventSchema } from "@shared/schemas/needs-you.js";
import type { ForwardWindow } from "../../notifications/bring-forward.js";
import { EMPTY_NEEDS_YOU_LEDGER } from "../../notifications/needs-you-ledger.js";
import type { NeedsYouSnapshot } from "../../notifications/needs-you-notifier.js";
import {
  recordWithdrawalNoticesRead,
  resetWithdrawalNoticesForTests,
} from "../../notifications/needs-you-withdrawals.js";
import {
  hostileApproval,
  hostileQuestion,
  hostileSession,
  hostileWithdrawal,
} from "../../notifications/__tests__/needs-you-fixtures.js";
import {
  POLL_MS,
  TRIGGER_DEBOUNCE_MS,
  openNeedsYouFromNotice,
  readNeedsYouSnapshot,
  setupNeedsYouBridge,
  type NeedsYouBridgeDeps,
} from "../needs-you-bridge.js";

interface Sent {
  readonly channel: string;
  readonly payload: unknown;
}

function fakeWindow(minimized = false): ForwardWindow & { readonly sent: Sent[]; readonly calls: string[] } {
  const sent: Sent[] = [];
  const calls: string[] = [];
  return {
    sent,
    calls,
    isMinimized: () => minimized,
    restore: () => calls.push("restore"),
    show: () => calls.push("show"),
    focus: () => calls.push("focus"),
    isDestroyed: () => false,
    webContents: { send: (channel: string, ...args: unknown[]) => sent.push({ channel, payload: args[0] }) },
  };
}

beforeEach(() => {
  reads.approvals = { ok: true, data: [] };
  reads.sessions = { ok: true, data: [] };
  reads.questions = { requests: [] };
  reads.questionsThrow = false;
  resetWithdrawalNoticesForTests();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("what main reads", () => {
  it("the approvals inbox, the sessions list, the waiting questions and the last withdrawal answer", async () => {
    const mission = hostileSession({ missionStatus: "paused_error" });
    const chat = hostileSession({ mode: "agent" });
    const approval = hostileApproval({ sessionId: chat.id });
    const question = hostileQuestion({ sessionId: mission.id });
    const withdrawal = hostileWithdrawal();
    reads.approvals = { ok: true, data: [approval] };
    reads.sessions = { ok: true, data: [mission, chat] };
    reads.questions = { requests: [question] };
    recordWithdrawalNoticesRead({
      ok: true,
      value: { state: "signed_in", notices: [withdrawal], complete: true, checkedAt: "2026-12-13T12:00:00.000Z" },
    });
    const snapshot = await readNeedsYouSnapshot();
    expect(snapshot?.entries.map((entry) => [entry.key, entry.place])).toEqual([
      [`approval:${approval.id}`, "chat"],
      [`withdrawal:${withdrawal.withdrawalId}`, "elsewhere"],
      [`question:${question.id}`, "mission"],
      [`mission:${mission.id}`, "mission"],
    ]);
  });

  it("answers null when any read fails, so nothing changes on a bad read", async () => {
    reads.approvals = { ok: false, data: [] };
    expect(await readNeedsYouSnapshot()).toBeNull();
    reads.approvals = { ok: true, data: [] };
    reads.sessions = { ok: false, data: [] };
    expect(await readNeedsYouSnapshot()).toBeNull();
    reads.sessions = { ok: true, data: [] };
    reads.questionsThrow = true;
    expect(await readNeedsYouSnapshot()).toBeNull();
  });
});

describe("the click", () => {
  const question = hostileQuestion();
  const snapshot: NeedsYouSnapshot = {
    entries: [
      {
        key: `question:${question.id}`,
        kind: "question",
        place: "chat",
        sessionId: question.sessionId,
        projectId: null,
        approvalId: null,
        expiresAt: question.expiresAt,
      },
    ],
  };

  it("brings the window forward and names the item, by ids only", async () => {
    const window = fakeWindow(true);
    await openNeedsYouFromNotice(`question:${question.id}`, {
      read: async () => snapshot,
      getWindow: () => window,
      createWindow: async () => null,
    });
    expect(window.calls).toEqual(["restore", "show", "focus"]);
    expect(window.sent).toEqual([
      {
        channel: EV.system.openNeedsYou,
        payload: { item: { kind: "question", sessionId: question.sessionId, projectId: null, approvalId: null } },
      },
    ]);
    expect(needsYouOpenEventSchema.safeParse(window.sent[0]?.payload).success).toBe(true);
  });

  it("opens the Needs you page when the item was handled or expired", async () => {
    const window = fakeWindow();
    await openNeedsYouFromNotice("approval:gone", { read: async () => snapshot, getWindow: () => window, createWindow: async () => null });
    await openNeedsYouFromNotice("approval:gone", { read: async () => null, getWindow: () => window, createWindow: async () => null });
    await openNeedsYouFromNotice(null, { read: async () => snapshot, getWindow: () => window, createWindow: async () => null });
    expect(window.sent.map((sent) => sent.payload)).toEqual([{ item: null }, { item: null }, { item: null }]);
  });

  it("opens a window when none is left, and says where to go again once it has loaded", async () => {
    vi.useFakeTimers();
    const created = fakeWindow();
    await openNeedsYouFromNotice(null, { read: async () => snapshot, getWindow: () => null, createWindow: async () => created });
    expect(created.sent).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(created.sent).toHaveLength(2);
  });
});

describe("mounting", () => {
  function deps(over: Partial<NeedsYouBridgeDeps> = {}) {
    const badges: number[] = [];
    let changed: (() => void) | null = null;
    let ready: () => void = () => undefined;
    const read = vi.fn(async (): Promise<NeedsYouSnapshot> => ({ entries: [] }));
    const unsubscribe = vi.fn();
    const base: NeedsYouBridgeDeps = {
      whenReady: () =>
        new Promise<void>((resolve) => {
          ready = resolve;
        }),
      read,
      settings: async () => ({ notify: true, badge: true }),
      isFocused: () => false,
      show: vi.fn(),
      setBadge: (count) => badges.push(count),
      ledger: { load: async () => EMPTY_NEEDS_YOU_LEDGER, save: async () => undefined },
      subscribe: (listener) => {
        changed = listener;
        return unsubscribe;
      },
      getWindow: () => null,
      createWindow: async () => null,
    };
    return {
      deps: { ...base, ...over },
      badges,
      read,
      unsubscribe,
      ready: () => ready(),
      fire: () => changed?.(),
    };
  }

  it("reads nothing before the database answers, then on signals and on its poll", async () => {
    vi.useFakeTimers();
    const h = deps();
    const teardown = setupNeedsYouBridge(h.deps);
    await vi.advanceTimersByTimeAsync(POLL_MS * 2);
    expect(h.read).not.toHaveBeenCalled();

    h.ready();
    await vi.advanceTimersByTimeAsync(0);
    expect(h.read).toHaveBeenCalledTimes(1);
    expect(h.badges).toEqual([0]);

    h.fire();
    h.fire();
    h.fire();
    await vi.advanceTimersByTimeAsync(TRIGGER_DEBOUNCE_MS);
    expect(h.read).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(h.read).toHaveBeenCalledTimes(3);

    teardown();
    expect(h.unsubscribe).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(POLL_MS * 3);
    expect(h.read).toHaveBeenCalledTimes(3);
  });
});
