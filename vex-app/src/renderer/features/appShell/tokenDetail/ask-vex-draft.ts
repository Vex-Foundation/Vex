/**
 * "Ask Vex" from the token modal: a new chat with its first message WRITTEN,
 * never sent.
 *
 * It writes the welcome composer's draft and opens the welcome stage (no
 * chat selected, no page over it), so the field holds "Tell me about BTC
 * today" with the caret in it. The person reads it, edits it or deletes it;
 * nothing reaches a model until they press Send. Not `openCreateSession`,
 * whose stashed turn is sent as soon as the chat is created.
 */

import { WELCOME_DRAFT_KEY, writeDraft } from "../../../lib/composer-drafts.js";
import { useUiStore } from "../../../stores/uiStore.js";
import { tickerForPrompt } from "../marketOverview/AskVexKey.js";

/** "Tell me about BTC today"; a ticker that is not plain text is not written. */
export function tokenQuestion(ticker: string): string {
  return `Tell me about ${tickerForPrompt(ticker) ?? "this token"} today`;
}

export function askVexDraft(message: string): void {
  writeDraft(WELCOME_DRAFT_KEY, message);
  const ui = useUiStore.getState();
  ui.setShellRoute({ kind: "none" });
  ui.setActiveSessionId(null);
}
