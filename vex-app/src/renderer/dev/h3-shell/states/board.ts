/**
 * STATE: BOARD - the Board page with no board to bind (no chat open, none
 * pinned), so the page draws its own head, its lead and the empty block
 * that names the next step. Desktop's own page (docs/design/H3-DESKTOP.md
 * sections 1.9 and 4.9): it keeps the whole column and 24.
 */

import { mergeAnswers, ok } from "../bridge.js";
import { baseAnswers } from "../fixtures/base.js";
import { CHATS, chatById } from "../fixtures/sessions.js";
import type { HarnessState } from "./types.js";

export const board: HarnessState = {
  id: "board",
  title: "Board: the page's head and lead, nothing bound yet",
  answers: () =>
    mergeAnswers(baseAnswers({ sessions: [...CHATS], pendingAll: [] }), {
      sessions: { get: ({ id }) => ok(chatById(id)) },
    }),
  ui: { activeSessionId: null, shellRoute: { kind: "board", origin: null } },
  ready: '[data-vex-area="shell-screen"] [data-vex-area="board-page-empty"]',
};
