/**
 * THE CHATS LIST'S MARKS (docs/design/H3-DESKTOP.md section 1.4, "A chat's
 * mark"; owner request 2026-12-14): what a chat is doing while the person is
 * in another one, drawn in the row's time slot so the row never changes width.
 *
 *   needs-you  an approval or a question waits in that chat   a still target
 *   working    an agent turn is running for that chat         three dots pulsing
 *   new-reply  a turn ended while the person was elsewhere    the title in ink
 *   idle       none of these                                  the time, as before
 *
 * PRECEDENCE: Needs you, then Working, then New reply. Needs you wins over
 * Working because it is the one that needs the person to act, and a turn that
 * raised the card has nothing more to say until they do. A New reply under
 * either is kept, and shows once they end. The open chat shows Working and
 * Needs you too; it never shows New reply, since it is being read.
 *
 * WHERE THE FACTS COME FROM (all pure here; `lib/api/chat-marks.ts` wires
 * them):
 *
 *   - working: a runner holding the session's lease, the same fact
 *     `EV.engine.controlState` pushes as `leaseActive` for every session, at
 *     a lease's claim and at its release. `runtime.listWorking` seeds it and
 *     is the net under a missed push. A push newer than the read wins for its
 *     session (`applyWorkingSnapshot`), so a late read never undoes a fresher
 *     edge.
 *   - needs you: the app-wide pending approvals (Needs you's own read) less
 *     the Lighter desk's, which are decided in the desk's dialog and not in a
 *     chat (`ApprovalsRegion`'s split), and the questions the agent is waiting
 *     on (`askUser.listPending`).
 *   - new reply: renderer-side. A session that stops working while it is not
 *     the open chat is unseen until the person opens it. Not persisted: a
 *     restart forgets it, as the turn it marked is then only history.
 *
 * Mission rows keep their own tag (RUNNING, WAITING and the rest,
 * `session-row-state.ts`); these marks are for the rows without one.
 */

import type { ApprovalPendingGlobalDto } from "@shared/schemas/approvals.js";
import type { AskUserRequestDto } from "@shared/schemas/ask-user.js";
import { questionWaits } from "@shared/needs-you-entries.js";

export type ChatRowMark = "needs-you" | "working" | "new-reply" | "idle";

export interface ChatRowFacts {
  readonly needsYou: boolean;
  readonly working: boolean;
  readonly unseen: boolean;
}

/** The one mark a row draws, by the precedence above. */
export function chatRowMarkOf(facts: ChatRowFacts): ChatRowMark {
  if (facts.needsYou) return "needs-you";
  if (facts.working) return "working";
  if (facts.unseen) return "new-reply";
  return "idle";
}

/** The words a screen reader hears in the row's name, where the time was. */
export const CHAT_MARK_WORDS: Readonly<Record<Exclude<ChatRowMark, "idle">, string>> = {
  "needs-you": "Needs you",
  working: "Working",
  "new-reply": "New reply",
};

/**
 * The row's trailing words: the mark's word where the mark takes the time's
 * place, the time then "new reply" where the time stays, the time alone when
 * idle.
 */
export function chatMarkWordsOf(mark: ChatRowMark, time: string): string {
  if (mark === "idle") return time;
  if (mark === "new-reply") return time.length === 0 ? CHAT_MARK_WORDS[mark] : `${time}, new reply`;
  return CHAT_MARK_WORDS[mark];
}

/** The sessions an approval or a question waits in. */
export function needsYouSessionIdsOf(
  approvals: readonly Pick<ApprovalPendingGlobalDto, "sessionId" | "origin">[] | null,
  questions: readonly Pick<AskUserRequestDto, "sessionId" | "status">[] | null,
): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const row of approvals ?? []) {
    if (row.origin === "desk" || row.sessionId === null) continue;
    ids.add(row.sessionId);
  }
  for (const request of questions ?? []) {
    if (questionWaits(request)) ids.add(request.sessionId);
  }
  return ids;
}

// -- The working and unseen facts ------------------------------------------

export interface ChatMarkFacts {
  /** Sessions with a turn running. */
  readonly working: ReadonlySet<string>;
  /** Sessions whose last turn ended while they were not open. */
  readonly unseen: ReadonlySet<string>;
  /** When each session's last pushed edge arrived (ms), so a read older than it loses. */
  readonly pushedAt: Readonly<Record<string, number>>;
}

export const NO_CHAT_MARK_FACTS: ChatMarkFacts = {
  working: new Set(),
  unseen: new Set(),
  pushedAt: {},
};

function withMember(set: ReadonlySet<string>, id: string, member: boolean): ReadonlySet<string> {
  if (set.has(id) === member) return set;
  const next = new Set(set);
  if (member) next.add(id);
  else next.delete(id);
  return next;
}

/**
 * One session's working fact changed. A session that stops working while it
 * is not the open chat becomes unseen; one that starts again keeps any unseen
 * mark under Working.
 */
function setWorking(
  facts: ChatMarkFacts,
  sessionId: string,
  working: boolean,
  openSessionId: string | null,
): Pick<ChatMarkFacts, "working" | "unseen"> {
  const was = facts.working.has(sessionId);
  const ended = was && !working;
  return {
    working: withMember(facts.working, sessionId, working),
    unseen: ended && sessionId !== openSessionId ? withMember(facts.unseen, sessionId, true) : facts.unseen,
  };
}

/** A control-state push: the session's lease, as the engine reported it at `at`. */
export function applyLeaseEdge(
  facts: ChatMarkFacts,
  edge: { readonly sessionId: string; readonly leaseActive: boolean; readonly at: number },
  openSessionId: string | null,
): ChatMarkFacts {
  return {
    ...setWorking(facts, edge.sessionId, edge.leaseActive, openSessionId),
    pushedAt: { ...facts.pushedAt, [edge.sessionId]: edge.at },
  };
}

/**
 * A `runtime.listWorking` read that started at `readAt`. Every session takes
 * the read's answer unless a push for it arrived at or after the read
 * started: that push is fresher than the read.
 */
export function applyWorkingSnapshot(
  facts: ChatMarkFacts,
  snapshot: { readonly sessionIds: readonly string[]; readonly readAt: number },
  openSessionId: string | null,
): ChatMarkFacts {
  const listed = new Set(snapshot.sessionIds);
  const fresher = (id: string): boolean => (facts.pushedAt[id] ?? -Infinity) >= snapshot.readAt;
  let next: ChatMarkFacts = facts;
  for (const id of new Set([...facts.working, ...listed])) {
    if (fresher(id)) continue;
    next = { ...next, ...setWorking(next, id, listed.has(id), openSessionId) };
  }
  return next;
}

/** The person opened the chat: its reply is seen. */
export function markSeen(facts: ChatMarkFacts, sessionId: string | null): ChatMarkFacts {
  if (sessionId === null || !facts.unseen.has(sessionId)) return facts;
  return { ...facts, unseen: withMember(facts.unseen, sessionId, false) };
}
