/**
 * STATES: CONTINUE IN VEX CLOUD - the dialog over a settled chat, opened by
 * the title bar's own key:
 *
 *   - `cloud-continue`          the stored summary, ready to send
 *   - `cloud-continue-new`      no summary yet, in a chat that still works here
 *   - `cloud-continue-sent`     sent, but the browser did not open
 *   - `cloud-continue-connect`  this computer is not connected
 *   - `cloud-mission`           a running mission that can move
 *   - `cloud-mission-sent`      a mission that waits in VEX Cloud
 *   - `cloud-mission-unsure`    taking it back without a clear answer
 */

import type { CloudSendChatResult } from "@shared/schemas/cloud-send.js";
import type { CloudMissionView } from "@shared/schemas/cloud-mission.js";
import { mergeAnswers, ok, type BridgeAnswers } from "../bridge.js";
import { FUNDING_CHAT } from "../fixtures/sessions.js";
import { twoDayChat } from "./two-day-chat.js";
import type { HarnessState } from "./types.js";

const KEY = '[data-vex-area="shell-status-strip"] button[aria-label="Continue in VEX Cloud"]';
const SEND = 'dialog[open] [data-vex-button="primary"]:not(:disabled)';
const SUMMARY =
  "You compared funding on two venues for a small ETH position. The rate was lower on the second one, but its book was thinner.\n\nYou decided to wait for the next funding window before opening anything. Still open: how large the first order should be.";

const chat = (hasSummary: boolean): CloudSendChatResult => ({
  status: "ready",
  chat: {
    id: FUNDING_CHAT.id,
    label: FUNDING_CHAT.title ?? "Untitled chat",
    detail: null,
    state: "edit",
    reason: "Read its summary first.",
    warning: null,
    text: null,
    maxText: 4_000,
    hasSummary,
    seal: "seal",
  },
});

async function press(selector: string): Promise<void> {
  const until = performance.now() + 20_000;
  for (;;) {
    const found = document.querySelector<HTMLElement>(selector);
    if (found !== null) return found.click();
    if (performance.now() > until) throw new Error(`nothing to press at ${selector}`);
    await new Promise((next) => setTimeout(next, 30));
  }
}

function state(
  id: string,
  title: string,
  answer: CloudSendChatResult,
  { presses, ready, more = {} }: { readonly presses: readonly string[]; readonly ready: string; readonly more?: BridgeAnswers },
): HarnessState {
  return {
    ...twoDayChat,
    id,
    title: `Continue in VEX Cloud: ${title}`,
    ready,
    answers: () =>
      mergeAnswers(
        twoDayChat.answers(),
        {
          cloudSend: {
            chat: () => ok(answer),
            summarizeChat: () => ({ promise: ok({ status: "ready", summary: SUMMARY, source: "stored" }), cancel: () => undefined }),
            continueChat: () => ok({ status: "sent", count: 1, expiresAt: "2027-01-03T12:00:00.000Z", opened: false }),
          },
        },
        more,
      ),
    afterMount: async () => {
      for (const selector of presses) await press(selector);
      while (document.querySelector(ready) === null) await new Promise((next) => setTimeout(next, 30));
    },
  };
}

const WORKING: BridgeAnswers = {
  runtime: {
    getState: () =>
      ok({
        sessionId: FUNDING_CHAT.id,
        hasActiveRun: false,
        missionRunId: null,
        status: null,
        stopReason: null,
        lastCheckpointAt: null,
        startedAt: null,
        iterationCount: null,
        leaseActive: false,
        leaseExpiresAt: null,
        pendingControlKind: null,
        stoppable: true,
        activity: { kind: "sleeping", nextWakeAt: "2027-01-01T12:00:00.000Z" },
      }),
  },
};

const mission = (view: CloudMissionView): BridgeAnswers => ({
  sessions: { get: () => ok({ ...FUNDING_CHAT, mode: "mission" }) },
  cloudSend: { mission: () => ok(view), takeBackMission: () => ok({ status: "unsure" }) },
});
const CAN_MOVE: CloudMissionView = {
  status: "ready",
  missionId: "mission-1",
  title: "Weekly ETH buys",
  goal: "Buy 50 USDC of ETH every week, and hold a small short on Lighter while funding is positive.",
  running: true,
  goesOn: ["Lighter", "Token swaps, on Uniswap"],
  cannotGoOn: ["Pendle"],
  staysBehind: [
    "Open position: ETH, size -0.5, on Lighter.",
    "Open stop order: buy 0.5 ETH, starts at 4200, on Lighter.",
    "Tokens it bought and still holds in your wallet here: ETH.",
  ],
  notes: [],
  progress:
    "This mission ran in Vex Desktop for 6 days and 2 hours, until December 28, 2026, 11:00 UTC.\nIts wallets held about $500.00 at the start. This is an estimate.\nFinished so far:\n* 3 swap on uniswap",
  seal: "seal",
};
const WAITING: CloudMissionView = { status: "handed_over", missionId: "mission-1", state: "offered" };
const BACK = "dialog[open] .vex-dialog-foot button:nth-of-type(2)";

export const CLOUD_CONTINUE_STATES: readonly HarnessState[] = [
  state("cloud-continue", "a summary to read", chat(true), { presses: [KEY], ready: "dialog[open] textarea" }),
  state("cloud-continue-new", "no summary, still working here", chat(false), {
    presses: [KEY],
    ready: "dialog[open] [data-vex-dialog-consequence]",
    more: WORKING,
  }),
  state("cloud-continue-sent", "sent, browser not opened", chat(true), {
    presses: [KEY, SEND],
    ready: 'dialog[open] h2[tabindex="-1"]',
  }),
  state(
    "cloud-continue-connect",
    "not connected",
    {
      status: "refused",
      problem: "not_connected",
      message: "This computer is not connected to VEX Cloud. Connect it first.",
      items: [],
    },
    { presses: [KEY], ready: SEND },
  ),
  state("cloud-mission", "a mission that can move", chat(true), {
    presses: [KEY],
    ready: "dialog[open] textarea",
    more: mission(CAN_MOVE),
  }),
  state("cloud-mission-sent", "a mission that waits there", chat(true), {
    presses: [KEY],
    ready: 'dialog[open] h2[tabindex="-1"]',
    more: mission(WAITING),
  }),
  state("cloud-mission-unsure", "taking it back, no clear answer", chat(true), {
    presses: [KEY, BACK],
    ready: 'dialog[open] [data-vex-button="ink"]',
    more: mission(WAITING),
  }),
];
