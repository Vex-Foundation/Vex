/**
 * STATE: ASK USER - the question card in the composer's seat while Vex waits
 * on an answer (`ask-user/AskUserCard.tsx`).
 *
 * The swap chat at its `thinking` stage (`fixtures/swap-chat.ts`): the ask,
 * "Swap 200 USDC to ETH on Base.", came without a slippage, so the turn asked
 * one single-pick question with three options and ended, and the run is idle
 * while the question waits. `askUser.list` answers the open chat with it and
 * `askUser.listPending` lists it for Needs you, as main does.
 *
 * A question is not an approval: the card has Submit and Skip, no Approve,
 * and a press on either here is answered with the harness refusal like any
 * unanswered write.
 */

import type { AskUserListResult, AskUserRequestDto } from "@shared/schemas/ask-user.js";
import type { RuntimeStateDto } from "@shared/schemas/runtime.js";
import { mergeAnswers, ok } from "../bridge.js";
import { isoAt, MINUTE } from "../clock.js";
import { baseAnswers } from "../fixtures/base.js";
import { CHATS, chatById, SWAP_CHAT } from "../fixtures/sessions.js";
import { swapChatAnswers } from "../fixtures/swap-chat.js";
import { fixture } from "../mark.js";
import type { HarnessState } from "./types.js";

const QUESTION: AskUserRequestDto = fixture("ask-user.request", {
  id: "4833a5e1-0000-4000-8000-000000000001",
  sessionId: SWAP_CHAT.id,
  status: "pending",
  questions: [
    {
      header: "Slippage",
      question: "How far may the price move before the swap should stop?",
      multiSelect: false,
      options: [
        { label: "0.5%", description: "The usual for USDC to ETH on Base." },
        { label: "0.3%", description: "Tighter. The swap may stop if ETH moves." },
        { label: "1%", description: "Looser. Fills in a fast market." },
      ],
    },
  ],
  answers: null,
  expiresAt: isoAt(10 * MINUTE),
  createdAt: isoAt(-1_000),
  updatedAt: isoAt(-1_000),
});

const WAITING: AskUserListResult = { requests: [QUESTION] };

/** The turn ended on the question; nothing runs while it waits. */
const IDLE: RuntimeStateDto = {
  sessionId: SWAP_CHAT.id,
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
  stoppable: false,
  activity: { kind: "none" },
};

export const askUser: HarnessState = {
  id: "ask-user",
  title: "Ask user: one waiting question in the composer's seat",
  answers: () =>
    mergeAnswers(
      baseAnswers({ sessions: [...CHATS], pendingAll: [] }),
      { sessions: { get: ({ id }) => ok(chatById(id)) } },
      swapChatAnswers("thinking"),
      {
        runtime: { getState: () => ok(IDLE) },
        askUser: {
          list: ({ sessionId }) => ok(sessionId === SWAP_CHAT.id ? WAITING : { requests: [] }),
          listPending: () => ok(WAITING),
        },
      },
    ),
  ui: { activeSessionId: SWAP_CHAT.id, shellRoute: { kind: "none" } },
  ready: '[data-vex-area="ask-user-card"]',
};
