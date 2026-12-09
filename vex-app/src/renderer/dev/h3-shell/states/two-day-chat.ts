/**
 * STATE: TWO-DAY CHAT - a settled conversation that spans yesterday and
 * today (`fixtures/two-day-chat.ts`): day lines over its first row and where
 * today begins, the person's messages as the bubble alone, earlier answers'
 * keys taking no room, and Vex's answers with a list, a quote and a numbered
 * list in her bubble.
 */

import { mergeAnswers, ok } from "../bridge.js";
import { baseAnswers } from "../fixtures/base.js";
import { CHATS, chatById, FUNDING_CHAT } from "../fixtures/sessions.js";
import { twoDayChatAnswers } from "../fixtures/two-day-chat.js";
import type { HarnessState } from "./types.js";

export const twoDayChat: HarnessState = {
  id: "two-day-chat",
  title: "Two-day chat: day lines, the bubble alone, lists and a quote",
  answers: () =>
    mergeAnswers(
      baseAnswers({ sessions: [...CHATS], pendingAll: [] }),
      { sessions: { get: ({ id }) => ok(chatById(id)) } },
      twoDayChatAnswers(),
    ),
  ui: { activeSessionId: FUNDING_CHAT.id, shellRoute: { kind: "none" } },
  ready: '[data-vex-area="chat-transcript"] [data-vex-day-separator]',
};
