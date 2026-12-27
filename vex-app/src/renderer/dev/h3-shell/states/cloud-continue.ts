/**
 * STATES: CONTINUE IN VEX CLOUD - the dialog over a settled chat, opened by
 * the title bar's own key:
 *
 *   - `cloud-continue`          the stored summary, ready to send
 *   - `cloud-continue-new`      no summary yet, in a chat that still works here
 *   - `cloud-continue-sent`     sent, but the browser did not open
 *   - `cloud-continue-connect`  this computer is not connected
 */

import type { CloudSendChatResult } from "@shared/schemas/cloud-send.js";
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
];
