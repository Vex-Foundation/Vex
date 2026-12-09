/**
 * STATE: NEEDS ELSEWHERE - Phase B's Needs-you band (B2; VEX Cloud's
 * SYSTEM.md part 5): the welcome on screen with her panel hidden, while the
 * swap approval waits in its own chat. Nothing on screen holds the card, so
 * the band runs across the top of the chat's column under the header: what
 * waits, where, its kind and Review, and her circle in the header reads
 * Needs you, reversed. Review only opens the Needs you page.
 */

import { mergeAnswers, ok } from "../bridge.js";
import { baseAnswers } from "../fixtures/base.js";
import { CHATS, chatById } from "../fixtures/sessions.js";
import { swapPendingAll } from "../fixtures/swap-chat.js";
import type { HarnessState } from "./types.js";

export const needsElsewhere: HarnessState = {
  id: "needs-elsewhere",
  title: "Needs you elsewhere: the band over the welcome, her panel hidden",
  answers: () =>
    mergeAnswers(baseAnswers({ sessions: [...CHATS], pendingAll: swapPendingAll("waiting") }), {
      sessions: { get: ({ id }) => ok(chatById(id)) },
    }),
  ui: { activeSessionId: null, shellRoute: { kind: "none" }, vexOpenChat: false },
  // The band at 1024 and up; under it the console line keeps the job.
  ready:
    '[data-vex-screen="appShell"]:has([data-vex-area="welcome-opening"])'
    + ':is(:has([data-vex-area="needs-you-band"]), :has([data-vex-tier="band"]))',
};
