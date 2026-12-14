/**
 * STATE: THE CHATS LIST'S MARKS (docs/design/H3-DESKTOP.md section 1.4, "A
 * chat's mark"; owner request 2026-12-14): what each chat is doing while the
 * person is in another one, in the row's time slot.
 *
 *   Swap USDC to ETH on Base   open, a live turn: Working (the open row too)
 *   Weekly ETH buys            a mission: its RUNNING tag, as before
 *   BTC 4h read                an approval waits in it: Needs you
 *   Lighter funding rates      a turn ended while it was not open: New reply
 *   Bridge to Arbitrum         a turn running in the background: Working
 *   the rest                   idle: the time
 *
 * Every mark comes the product's way: `runtime.listWorking` answers the two
 * working chats, the app-wide inbox lists the approval in BTC 4h read
 * (`elsewherePendingAll`), and the new reply is two lease pushes on
 * `engine.onControlState` for Lighter funding rates, claimed then released,
 * as main sends them when a background turn runs and ends. The open chat's
 * own turn is the thinking state's (`streamTheTurn`).
 *
 * Under 1280 the chats are the rail and no row is drawn, so the state is
 * ready once the marks stand or the rail does. The list is then read down to
 * its last marked chat, as a person would scroll it.
 */

import { CONTROL_STATE_EVENT_TYPE, type ControlStateEvent } from "@shared/schemas/runtime.js";
import { mergeAnswers, ok, type HarnessBridge } from "../bridge.js";
import { isoAt, MINUTE } from "../clock.js";
import { baseAnswers } from "../fixtures/base.js";
import { CHATS, chatById, FUNDING_CHAT, SWAP_CHAT } from "../fixtures/sessions.js";
import { elsewherePendingAll, swapChatAnswers } from "../fixtures/swap-chat.js";
import { H3_HARNESS_MARK } from "../mark.js";
import { streamTheTurn, untilFrame } from "./thinking.js";
import type { HarnessState } from "./types.js";

/** "Bridge to Arbitrum": a turn running in the background. */
const BACKGROUND_CHAT = CHATS[4] ?? SWAP_CHAT;

function lease(sessionId: string, leaseActive: boolean): ControlStateEvent {
  return {
    type: CONTROL_STATE_EVENT_TYPE,
    sessionId,
    missionRunId: null,
    runStatus: null,
    stopReason: null,
    pendingControlKind: null,
    leaseActive,
    leaseExpiresAt: leaseActive ? isoAt(MINUTE) : null,
    correlationId: H3_HARNESS_MARK,
  };
}

const MARKS = ["working", "needs-you", "new-reply"] as const;

function marksStand(): boolean {
  if (document.querySelector('[data-vex-area="sessions-sidebar"][data-rail]') !== null) return true;
  return MARKS.every((mark) => document.querySelector(`[data-chat-mark="${mark}"]`) !== null);
}

async function markTheChats(bridge: HarnessBridge): Promise<void> {
  await bridge.whenSubscribed("engine.onControlState");
  bridge.emit("engine.onControlState", lease(FUNDING_CHAT.id, true));
  bridge.emit("engine.onControlState", lease(FUNDING_CHAT.id, false));
  await streamTheTurn(bridge);
  await untilFrame(marksStand);
  // The list read down to its last marked chat, as a person scrolls it, so
  // every mark stands in the capture.
  const last = Array.from(document.querySelectorAll("[data-chat-mark]")).at(-1);
  last?.scrollIntoView({ block: "nearest", inline: "nearest" });
}

export const chatMarks: HarnessState = {
  id: "chat-marks",
  title: "The chats list's marks: working, needs you and a new reply",
  answers: () =>
    mergeAnswers(
      baseAnswers({ sessions: [...CHATS], pendingAll: elsewherePendingAll() }),
      { sessions: { get: ({ id }) => ok(chatById(id)) } },
      swapChatAnswers("thinking"),
      { runtime: { listWorking: () => ok({ sessionIds: [SWAP_CHAT.id, BACKGROUND_CHAT.id] }) } },
    ),
  ui: { activeSessionId: SWAP_CHAT.id, shellRoute: { kind: "none" } },
  ready: '[data-vex-island-state="thinking"]',
  afterMount: markTheChats,
};
