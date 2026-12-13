/**
 * The "Vex needs you" notifier: one notification per item, coalesced, the
 * expiry warning once, nothing while Vex is focused, the badge following the
 * count, each switch off meaning silence, and no title, amount, token or
 * address in any word it shows. Every effect is a fake here: no OS call.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { needsYouEntriesOf, type NeedsYouEntry } from "@shared/needs-you-entries.js";
import { NEEDS_YOU_NOTICE_TITLE } from "../needs-you-copy.js";
import { EMPTY_NEEDS_YOU_LEDGER, type NeedsYouLedgerState, type NeedsYouLedgerStore } from "../needs-you-ledger.js";
import {
  NEEDS_YOU_COALESCE_MS,
  createNeedsYouNotifier,
  type NeedsYouNotice,
  type NeedsYouNotifier,
  type NeedsYouNotifierSettings,
} from "../needs-you-notifier.js";
import {
  HOSTILE_FRAGMENTS,
  hostileApproval,
  hostileQuestion,
  hostileSession,
  hostileWithdrawal,
} from "./needs-you-fixtures.js";

/** Built from its code point so this file holds no dash itself. */
const EM_DASH = String.fromCodePoint(0x2014);

const NOW = Date.parse("2026-12-13T12:00:00.000Z");
const MINUTE = 60_000;

interface Harness {
  readonly notifier: NeedsYouNotifier;
  readonly shown: NeedsYouNotice[];
  readonly badges: number[];
  readonly opened: (string | null)[];
  readonly saved: NeedsYouLedgerState[];
  entries: readonly NeedsYouEntry[];
  focused: boolean;
  readFails: boolean;
  settings: NeedsYouNotifierSettings;
}

function memoryLedger(initial: NeedsYouLedgerState, saved: NeedsYouLedgerState[]): NeedsYouLedgerStore {
  return {
    load: async () => initial,
    save: async (state) => {
      saved.push(state);
    },
  };
}

function harness(initial: NeedsYouLedgerState = EMPTY_NEEDS_YOU_LEDGER): Harness {
  const shown: NeedsYouNotice[] = [];
  const badges: number[] = [];
  const opened: (string | null)[] = [];
  const saved: NeedsYouLedgerState[] = [];
  const state: Omit<Harness, "notifier"> = {
    shown,
    badges,
    opened,
    saved,
    entries: [],
    focused: false,
    readFails: false,
    settings: { notify: true, badge: true },
  };
  const notifier = createNeedsYouNotifier({
    read: async () => (state.readFails ? null : { entries: state.entries }),
    settings: async () => state.settings,
    isFocused: () => state.focused,
    show: (notice) => shown.push(notice),
    setBadge: (count) => badges.push(count),
    open: (key) => opened.push(key),
    ledger: memoryLedger(initial, saved),
  });
  return Object.assign(state, { notifier });
}

/** One read and act, then the coalescing window. */
async function settle(h: Harness): Promise<void> {
  await h.notifier.refresh();
  await vi.advanceTimersByTimeAsync(NEEDS_YOU_COALESCE_MS);
}

function bodies(h: Harness): string[] {
  return h.shown.map((notice) => notice.body);
}

const missionSession = hostileSession({ mode: "mission" });
const chatSession = hostileSession({ mode: "agent" });

function entriesOf(input: Partial<Parameters<typeof needsYouEntriesOf>[0]>): readonly NeedsYouEntry[] {
  return needsYouEntriesOf({
    approvals: input.approvals ?? [],
    sessions: input.sessions ?? [missionSession, chatSession],
    questions: input.questions ?? [],
    withdrawals: input.withdrawals ?? [],
  });
}

let active: Harness | null = null;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});

afterEach(() => {
  active?.notifier.dispose();
  active = null;
  vi.useRealTimers();
});

function start(initial?: NeedsYouLedgerState): Harness {
  active = harness(initial);
  return active;
}

describe("the words, by kind", () => {
  it("an approval in a mission, in a chat, and with no session", async () => {
    const cases = [
      { approval: hostileApproval({ sessionId: missionSession.id }), body: "1 approval waiting in a mission" },
      { approval: hostileApproval({ sessionId: chatSession.id }), body: "1 approval waiting in a chat" },
      { approval: hostileApproval({ sessionId: null }), body: "1 approval waiting" },
    ];
    for (const { approval, body } of cases) {
      const h = start();
      h.entries = entriesOf({ approvals: [approval] });
      await settle(h);
      expect(h.shown).toHaveLength(1);
      expect(h.shown[0]?.title).toBe(NEEDS_YOU_NOTICE_TITLE);
      expect(h.shown[0]?.body).toBe(body);
      h.notifier.dispose();
    }
  });

  it("a question, and a mission paused on an error, a contract or a form", async () => {
    const h = start();
    h.entries = entriesOf({ questions: [hostileQuestion({ sessionId: chatSession.id })] });
    await settle(h);
    expect(bodies(h)).toEqual(["Vex has a question for you"]);
    h.notifier.dispose();

    for (const missionStatus of ["paused_error", "paused_plan_acceptance", "paused_user_form"] as const) {
      const m = start();
      m.entries = entriesOf({ sessions: [hostileSession({ missionStatus })] });
      await settle(m);
      expect(bodies(m)).toEqual(["A mission stopped and needs you"]);
      m.notifier.dispose();
    }
  });

  it("a mission the user paused, or one asleep until its wake, raises nothing", async () => {
    const h = start();
    h.entries = entriesOf({
      sessions: [hostileSession({ missionStatus: "paused_user" }), hostileSession({ missionStatus: "paused_wake" })],
    });
    await settle(h);
    expect(h.shown).toEqual([]);
    expect(h.badges.at(-1)).toBe(0);
  });

  it("several at once: one notification that counts them", async () => {
    const h = start();
    h.entries = entriesOf({
      approvals: [hostileApproval({ sessionId: missionSession.id })],
      questions: [hostileQuestion()],
      sessions: [missionSession, hostileSession({ missionStatus: "paused_error" })],
    });
    await settle(h);
    expect(bodies(h)).toEqual(["3 things are waiting"]);
  });
});

describe("nothing a person or the model wrote ever shows", () => {
  it("hostile titles, amounts, tokens and addresses stay out of every word", async () => {
    const h = start();
    const later = new Date(NOW + 40 * MINUTE).toISOString();
    // Each kind alone, then all together, then the expiry warning.
    const kinds: readonly (readonly NeedsYouEntry[])[] = [
      entriesOf({ approvals: [hostileApproval({ sessionId: missionSession.id, expiresAt: later })] }),
      entriesOf({ approvals: [hostileApproval({ sessionId: chatSession.id, projectId: "4f0c8a52-1d7e-4c1b-9b8e-1f2a3b4c5d6e" })] }),
      entriesOf({ questions: [hostileQuestion({ sessionId: missionSession.id })] }),
      entriesOf({ sessions: [hostileSession({ missionStatus: "paused_error" })] }),
      entriesOf({ withdrawals: [hostileWithdrawal()] }),
    ];
    for (const entries of kinds) {
      h.entries = entries;
      await settle(h);
    }
    h.entries = kinds.flat();
    await settle(h);
    const warned = hostileApproval({ sessionId: missionSession.id, expiresAt: later });
    h.entries = entriesOf({ approvals: [warned] });
    await settle(h);
    vi.setSystemTime(Date.parse(later) - 9 * MINUTE);
    await settle(h);

    expect(h.shown.length).toBeGreaterThanOrEqual(6);
    for (const notice of h.shown) {
      for (const fragment of HOSTILE_FRAGMENTS) {
        expect(notice.title).not.toContain(fragment);
        expect(notice.body).not.toContain(fragment);
      }
      expect(notice.body).not.toContain(EM_DASH);
    }
    expect(bodies(h)).toContain("An approval expires in 9 minutes");
  });
});

describe("once per item", () => {
  it("never repeats for an item that keeps waiting", async () => {
    const h = start();
    h.entries = entriesOf({ approvals: [hostileApproval({ sessionId: chatSession.id })] });
    await settle(h);
    await settle(h);
    await settle(h);
    expect(h.shown).toHaveLength(1);
  });

  it("coalesces a burst into one notification, and the next arrival is its own", async () => {
    const h = start();
    const first = hostileApproval({ sessionId: chatSession.id });
    h.entries = entriesOf({ approvals: [first] });
    await h.notifier.refresh();
    await vi.advanceTimersByTimeAsync(1_000);
    const second = hostileQuestion();
    h.entries = entriesOf({ approvals: [first], questions: [second] });
    await h.notifier.refresh();
    expect(h.shown).toEqual([]);
    await vi.advanceTimersByTimeAsync(NEEDS_YOU_COALESCE_MS);
    expect(bodies(h)).toEqual(["2 things are waiting"]);

    h.entries = entriesOf({ approvals: [first], questions: [second, hostileQuestion()] });
    await settle(h);
    expect(bodies(h)).toEqual(["2 things are waiting", "Vex has a question for you"]);
  });

  it("does not repeat after a restart for an item that survived it", async () => {
    const h = start();
    const approval = hostileApproval({ sessionId: chatSession.id });
    h.entries = entriesOf({ approvals: [approval] });
    await settle(h);
    expect(h.shown).toHaveLength(1);
    const persisted = h.saved.at(-1);
    expect(persisted?.notified).toEqual([`approval:${approval.id}`]);
    h.notifier.dispose();

    const restarted = start(persisted);
    restarted.entries = entriesOf({ approvals: [approval] });
    await settle(restarted);
    expect(restarted.shown).toEqual([]);
  });

  it("forgets an item once it stops waiting, so a mission that pauses again notifies again", async () => {
    const h = start();
    const paused = hostileSession({ missionStatus: "paused_error" });
    h.entries = entriesOf({ sessions: [paused] });
    await settle(h);
    h.entries = entriesOf({ sessions: [{ ...paused, missionStatus: "running" }] });
    await settle(h);
    expect(h.saved.at(-1)?.notified).toEqual([]);
    h.entries = entriesOf({ sessions: [paused] });
    await settle(h);
    expect(bodies(h)).toEqual(["A mission stopped and needs you", "A mission stopped and needs you"]);
  });

  it("drops an item handled before the burst was shown", async () => {
    const h = start();
    h.entries = entriesOf({ questions: [hostileQuestion()] });
    await h.notifier.refresh();
    h.entries = [];
    await h.notifier.refresh();
    await vi.advanceTimersByTimeAsync(NEEDS_YOU_COALESCE_MS);
    expect(h.shown).toEqual([]);
  });

  it("changes nothing when a read fails", async () => {
    const h = start();
    h.entries = entriesOf({ questions: [hostileQuestion()] });
    await settle(h);
    h.readFails = true;
    await settle(h);
    expect(h.badges).toEqual([1]);
    expect(h.shown).toHaveLength(1);
  });
});

describe("the expiry warning", () => {
  it("fires once, about ten minutes before the approval's own expiry", async () => {
    const h = start();
    const expiresAt = new Date(NOW + 60 * MINUTE).toISOString();
    const approval = hostileApproval({ sessionId: missionSession.id, expiresAt });
    h.entries = entriesOf({ approvals: [approval] });
    await settle(h);
    expect(bodies(h)).toEqual(["1 approval waiting in a mission"]);

    vi.setSystemTime(NOW + 49 * MINUTE);
    await settle(h);
    expect(h.shown).toHaveLength(1);

    vi.setSystemTime(NOW + 50 * MINUTE + 1);
    await settle(h);
    expect(bodies(h).at(-1)).toBe("An approval expires in 10 minutes");
    h.shown.at(-1)?.onClick();
    expect(h.opened).toEqual([`approval:${approval.id}`]);

    vi.setSystemTime(NOW + 55 * MINUTE);
    await settle(h);
    vi.setSystemTime(NOW + 59 * MINUTE);
    await settle(h);
    expect(h.shown).toHaveLength(2);
  });

  it("is not raised for an approval that arrived already that close: its arrival said it", async () => {
    const h = start();
    const expiresAt = new Date(NOW + 10 * MINUTE).toISOString();
    h.entries = entriesOf({ approvals: [hostileApproval({ sessionId: chatSession.id, expiresAt })] });
    await settle(h);
    vi.setSystemTime(NOW + 5 * MINUTE);
    await settle(h);
    expect(bodies(h)).toEqual(["1 approval waiting in a chat"]);
  });

  it("several due together share one warning", async () => {
    const h = start();
    const a = new Date(NOW + 30 * MINUTE).toISOString();
    const b = new Date(NOW + 31 * MINUTE).toISOString();
    h.entries = entriesOf({
      approvals: [hostileApproval({ sessionId: chatSession.id, expiresAt: a }), hostileApproval({ sessionId: chatSession.id, expiresAt: b })],
    });
    await settle(h);
    vi.setSystemTime(NOW + 22 * MINUTE);
    await settle(h);
    expect(bodies(h)).toEqual(["2 things are waiting", "2 approvals expire within 8 minutes"]);
    h.shown.at(-1)?.onClick();
    expect(h.opened).toEqual([null]);
  });

  it("is spent quietly while Vex is focused", async () => {
    const h = start();
    const expiresAt = new Date(NOW + 30 * MINUTE).toISOString();
    h.entries = entriesOf({ approvals: [hostileApproval({ sessionId: chatSession.id, expiresAt })] });
    await settle(h);
    h.focused = true;
    vi.setSystemTime(NOW + 21 * MINUTE);
    await settle(h);
    h.focused = false;
    vi.setSystemTime(NOW + 22 * MINUTE);
    await settle(h);
    expect(h.shown).toHaveLength(1);
  });
});

describe("focus", () => {
  it("raises nothing while a Vex window is focused, and nothing later for what was seen", async () => {
    const h = start();
    h.focused = true;
    h.entries = entriesOf({ approvals: [hostileApproval({ sessionId: chatSession.id })] });
    await settle(h);
    h.focused = false;
    await settle(h);
    expect(h.shown).toEqual([]);
    expect(h.badges.at(-1)).toBe(1);
  });

  it("drops a held burst when the window takes focus before it shows", async () => {
    const h = start();
    h.entries = entriesOf({ questions: [hostileQuestion()] });
    await h.notifier.refresh();
    h.focused = true;
    await vi.advanceTimersByTimeAsync(NEEDS_YOU_COALESCE_MS);
    h.focused = false;
    await settle(h);
    expect(h.shown).toEqual([]);
  });
});

describe("the click", () => {
  it("names the one item it was about, and the Needs you page for several", async () => {
    const h = start();
    const question = hostileQuestion();
    h.entries = entriesOf({ questions: [question] });
    await settle(h);
    h.shown[0]?.onClick();
    h.entries = entriesOf({ questions: [question, hostileQuestion(), hostileQuestion()] });
    await settle(h);
    h.shown[1]?.onClick();
    expect(h.opened).toEqual([`question:${question.id}`, null]);
  });
});

describe("the badge", () => {
  it("follows the count and clears at 0", async () => {
    const h = start();
    h.entries = entriesOf({ questions: [hostileQuestion()] });
    await settle(h);
    h.entries = entriesOf({ questions: [hostileQuestion(), hostileQuestion()], approvals: [hostileApproval()] });
    await settle(h);
    h.entries = [];
    await settle(h);
    expect(h.badges).toEqual([1, 3, 0]);
  });
});

describe("the switches", () => {
  it("notify off: no notification, the badge still counts, and turning it on later does not replay", async () => {
    const h = start();
    h.settings = { notify: false, badge: true };
    h.entries = entriesOf({ approvals: [hostileApproval({ sessionId: chatSession.id, expiresAt: new Date(NOW + 20 * MINUTE).toISOString() })] });
    await settle(h);
    vi.setSystemTime(NOW + 11 * MINUTE);
    await settle(h);
    expect(h.shown).toEqual([]);
    expect(h.badges.at(-1)).toBe(1);
    h.settings = { notify: true, badge: true };
    await settle(h);
    expect(h.shown).toEqual([]);
  });

  it("badge off: the count is cleared and stays cleared", async () => {
    const h = start();
    h.settings = { notify: true, badge: false };
    h.entries = entriesOf({ questions: [hostileQuestion(), hostileQuestion()] });
    await settle(h);
    expect(h.badges).toEqual([0]);
    expect(h.shown).toHaveLength(1);
  });

  it("both off: no notification and no badge", async () => {
    const h = start();
    h.settings = { notify: false, badge: false };
    h.entries = entriesOf({ approvals: [hostileApproval()], questions: [hostileQuestion()] });
    await settle(h);
    expect(h.shown).toEqual([]);
    expect(h.badges.every((count) => count === 0)).toBe(true);
  });
});
