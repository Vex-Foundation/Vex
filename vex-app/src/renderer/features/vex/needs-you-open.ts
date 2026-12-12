/**
 * OPEN WHAT A NEEDS YOU ROW NAMES, NEVER DECIDE IT (docs/design/H3-DESKTOP.md
 * section 1.5: "Review opening its card"). Every Needs you key reads this:
 * the console's row and the page strip's decision, as R3's sidebar list did.
 *
 *   - an approval in the chat already open scrolls its card into view and
 *     focuses it;
 *   - one raised elsewhere opens its session (mode first, then the selection,
 *     then the page closed, as the approvals inbox always has);
 *   - a Studio project's approval (it carries `projectId`, and its
 *     `sessionId` is the project's backing session, which is no chat) or an
 *     approval with no session opens the Needs you page on its own card
 *     (`approvalId`), whose Reject takes the focus, as R3's header control
 *     did; it never leaves Studio for the backing session;
 *   - a mission opens its session;
 *   - a waiting question opens its session, where the question card sits in
 *     the composer's seat;
 *   - a withdrawal this app did not start opens the funding page.
 *
 * A click on the "Vex needs you" system notification opens the same way
 * (`useNeedsYouNoticeClicks`): main names the item by ids, or names none
 * (several were waiting, or the one it named was handled or expired) and the
 * Needs you page opens.
 *
 * Nothing here approves anything: the REAL FUNDS decision stays in the card's
 * own two-step confirm.
 */

import { useEffect } from "react";
import { useUiStore } from "../../stores/uiStore.js";
import { revealApprovalCard } from "../appShell/ApprovalCard/reveal-approval-card.js";
import type { NeedsYouItem } from "./needs-you.js";

/** What opening an item reads of it: its kind and ids, never its words. */
export type NeedsYouOpenTarget = Pick<NeedsYouItem, "kind" | "sessionId" | "projectId" | "approvalId">;

/** The Needs you page, on its first decision. */
export function openNeedsYouPage(): void {
  useUiStore.getState().setShellRoute({ kind: "needsYou", origin: null, approvalId: null });
}

export function openNeedsYouItem(item: NeedsYouItem): void {
  openNeedsYouTarget(item);
}

/** Open by kind and ids alone: a Needs you key, or a click on the system notification. */
export function openNeedsYouTarget(item: NeedsYouOpenTarget): void {
  const ui = useUiStore.getState();
  if (item.kind === "withdrawal") {
    ui.setShellRoute({ kind: "vexCloudFunding", origin: null });
    return;
  }
  if (item.sessionId === null || (item.kind === "approval" && item.projectId !== null)) {
    ui.setShellRoute({ kind: "needsYou", origin: null, approvalId: item.approvalId });
    return;
  }
  const alreadyOpen = ui.runtimeMode !== "studio" && ui.activeSessionId === item.sessionId;
  if (!alreadyOpen) {
    ui.setRuntimeMode("agent");
    ui.setActiveSessionId(item.sessionId);
  }
  ui.setShellRoute({ kind: "none" });
  // Review takes you to the card: scrolled into view and focused, once the
  // chat has painted it (`ApprovalCard/reveal-approval-card.ts`, row S6b-07).
  if (item.approvalId !== null) revealApprovalCard(item.approvalId);
}

/**
 * Open what a click on the "Vex needs you" system notification names. Main
 * has already brought the window forward. Mount once, in the shell.
 */
export function useNeedsYouNoticeClicks(): void {
  useEffect(() => {
    const subscribe = window.vex?.system?.onOpenNeedsYou;
    if (typeof subscribe !== "function") return;
    return subscribe((event) => {
      if (event.item === null) openNeedsYouPage();
      else openNeedsYouTarget(event.item);
    });
  }, []);
}

/**
 * Whether an item's card is in the transcript beside the console: an approval
 * raised in the chat open in the agent shell, or a question asked there. Its
 * key points down at it. A Studio project's approval never is: its backing
 * session is no chat.
 */
export function needsYouItemIsHere(
  item: NeedsYouItem,
  where: { readonly runtimeMode: string; readonly activeSessionId: string | null },
): boolean {
  if (where.runtimeMode === "studio" || item.sessionId !== where.activeSessionId) return false;
  // A question's card is in the composer's seat of the chat that asked it.
  if (item.kind === "question") return true;
  return item.kind === "approval" && item.projectId === null;
}
