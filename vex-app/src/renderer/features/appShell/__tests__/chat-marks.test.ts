/**
 * The chats list's marks (docs/design/H3-DESKTOP.md section 1.4, "A chat's
 * mark"): the precedence, the words a screen reader hears, which sessions
 * an approval or a question waits in, and how the working and unseen facts
 * move with the lease's pushes, the read under them and an opened chat.
 */

import { describe, expect, it } from "vitest";
import {
  applyLeaseEdge,
  applyWorkingSnapshot,
  chatMarkWordsOf,
  chatRowMarkOf,
  markSeen,
  needsYouSessionIdsOf,
  NO_CHAT_MARK_FACTS,
  type ChatMarkFacts,
} from "../chat-marks.js";

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function facts(over: Partial<ChatMarkFacts> = {}): ChatMarkFacts {
  return { ...NO_CHAT_MARK_FACTS, ...over };
}

describe("the precedence", () => {
  it("Needs you wins over Working and New reply: it is the one that needs the person", () => {
    expect(chatRowMarkOf({ needsYou: true, working: true, unseen: true })).toBe("needs-you");
    expect(chatRowMarkOf({ needsYou: true, working: false, unseen: false })).toBe("needs-you");
  });

  it("Working wins over New reply", () => {
    expect(chatRowMarkOf({ needsYou: false, working: true, unseen: true })).toBe("working");
  });

  it("New reply shows when nothing runs or waits", () => {
    expect(chatRowMarkOf({ needsYou: false, working: false, unseen: true })).toBe("new-reply");
  });

  it("is idle with none of the three", () => {
    expect(chatRowMarkOf({ needsYou: false, working: false, unseen: false })).toBe("idle");
  });
});

describe("the words in the row's name", () => {
  it("says the mark where the mark takes the time's place", () => {
    expect(chatMarkWordsOf("working", "12:41")).toBe("Working");
    expect(chatMarkWordsOf("needs-you", "12:41")).toBe("Needs you");
  });

  it("keeps the time for a new reply, then says so", () => {
    expect(chatMarkWordsOf("new-reply", "12:41")).toBe("12:41, new reply");
    expect(chatMarkWordsOf("new-reply", "")).toBe("New reply");
  });

  it("is the time alone when idle", () => {
    expect(chatMarkWordsOf("idle", "Oct 28")).toBe("Oct 28");
  });
});

describe("where something waits", () => {
  it("takes every pending approval's session but the Lighter desk's and a session-less one", () => {
    const ids = needsYouSessionIdsOf(
      [
        { sessionId: A, origin: "agent" },
        { sessionId: B, origin: "desk" },
        { sessionId: null, origin: "agent" },
      ],
      null,
    );
    expect([...ids]).toEqual([A]);
  });

  it("takes a waiting question's session, never a settled one's", () => {
    const ids = needsYouSessionIdsOf(null, [
      { sessionId: A, status: "answered" },
      { sessionId: B, status: "pending" },
    ]);
    expect([...ids]).toEqual([B]);
  });

  it("is empty while neither read has answered", () => {
    expect(needsYouSessionIdsOf(null, null).size).toBe(0);
  });
});

describe("a lease edge", () => {
  it("marks the session working at the claim", () => {
    const next = applyLeaseEdge(facts(), { sessionId: A, leaseActive: true, at: 10 }, null);
    expect(next.working.has(A)).toBe(true);
    expect(next.unseen.has(A)).toBe(false);
    expect(next.pushedAt[A]).toBe(10);
  });

  it("leaves a reply unseen when the turn ends while another chat is open", () => {
    const running = facts({ working: new Set([A]) });
    const next = applyLeaseEdge(running, { sessionId: A, leaseActive: false, at: 20 }, B);
    expect(next.working.has(A)).toBe(false);
    expect(next.unseen.has(A)).toBe(true);
  });

  it("leaves nothing unseen when the turn ends in the open chat", () => {
    const running = facts({ working: new Set([A]) });
    const next = applyLeaseEdge(running, { sessionId: A, leaseActive: false, at: 20 }, A);
    expect(next.unseen.has(A)).toBe(false);
  });

  it("marks nothing unseen for a release it never saw start (a pause, a stop, an edit)", () => {
    const next = applyLeaseEdge(facts(), { sessionId: A, leaseActive: false, at: 20 }, B);
    expect(next.unseen.has(A)).toBe(false);
  });

  it("keeps an unseen reply under a new turn, so it shows again once the turn ends", () => {
    const unseen = facts({ unseen: new Set([A]) });
    const next = applyLeaseEdge(unseen, { sessionId: A, leaseActive: true, at: 30 }, B);
    expect(next.working.has(A)).toBe(true);
    expect(next.unseen.has(A)).toBe(true);
  });
});

describe("the working read", () => {
  it("seeds the turns that were running before the list listened", () => {
    const next = applyWorkingSnapshot(facts(), { sessionIds: [A, B], readAt: 5 }, null);
    expect([...next.working].sort()).toEqual([A, B].sort());
    expect(next.unseen.size).toBe(0);
  });

  it("ends a turn whose release was missed, as an unseen reply when not open", () => {
    const running = facts({ working: new Set([A]), pushedAt: { [A]: 1 } });
    const next = applyWorkingSnapshot(running, { sessionIds: [], readAt: 5 }, B);
    expect(next.working.has(A)).toBe(false);
    expect(next.unseen.has(A)).toBe(true);
  });

  it("never undoes a push that arrived after the read was asked for", () => {
    const pushed = facts({ working: new Set([A]), pushedAt: { [A]: 9 } });
    const next = applyWorkingSnapshot(pushed, { sessionIds: [], readAt: 5 }, null);
    expect(next.working.has(A)).toBe(true);
    const released = facts({ pushedAt: { [B]: 9 } });
    expect(applyWorkingSnapshot(released, { sessionIds: [B], readAt: 5 }, null).working.has(B)).toBe(false);
  });
});

describe("opening a chat", () => {
  it("clears its unseen reply and no other", () => {
    const unseen = facts({ unseen: new Set([A, B]) });
    const next = markSeen(unseen, A);
    expect([...next.unseen]).toEqual([B]);
  });

  it("changes nothing for no chat or a chat with nothing unseen", () => {
    const unseen = facts({ unseen: new Set([A]) });
    expect(markSeen(unseen, null)).toBe(unseen);
    expect(markSeen(unseen, B)).toBe(unseen);
  });
});
