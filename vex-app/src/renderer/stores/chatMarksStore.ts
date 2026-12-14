/**
 * Which chats have a turn running and which have a reply nobody has opened
 * yet: the chats list's Working and New reply marks (docs/design/
 * H3-DESKTOP.md section 1.4; the rules are `features/appShell/chat-marks.ts`).
 *
 * UI-only Zustand state, never persisted: the lease is the database's fact
 * (pushed by `EV.engine.controlState`, read by `runtime.listWorking`), and an
 * unseen reply is forgotten at a restart on purpose. Fed by one sync mounted
 * once per window (`ChatMarksSync`), read by the chats column and the chats
 * panel alike. The sync also writes which sessions something waits in, from
 * the Needs you reads, so a list reads one store and no query.
 */

import { create } from "zustand";
import {
  applyLeaseEdge,
  applyWorkingSnapshot,
  markSeen,
  NO_CHAT_MARK_FACTS,
  type ChatMarkFacts,
} from "../features/appShell/chat-marks.js";

interface ChatMarksState extends ChatMarkFacts {
  /** Sessions an approval or a question waits in (`needsYouSessionIdsOf`). */
  readonly needsYou: ReadonlySet<string>;
  readonly setNeedsYou: (sessionIds: ReadonlySet<string>) => void;
  readonly leaseEdge: (
    edge: { readonly sessionId: string; readonly leaseActive: boolean; readonly at: number },
    openSessionId: string | null,
  ) => void;
  readonly workingSnapshot: (
    snapshot: { readonly sessionIds: readonly string[]; readonly readAt: number },
    openSessionId: string | null,
  ) => void;
  readonly seen: (sessionId: string | null) => void;
  /** Back to nothing known (tests, and the harness between states). */
  readonly reset: () => void;
}

const NOBODY_WAITS: ReadonlySet<string> = new Set();

function sameMembers(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size !== b.size) return false;
  for (const id of a) if (!b.has(id)) return false;
  return true;
}

export const useChatMarksStore = create<ChatMarksState>()((set) => ({
  ...NO_CHAT_MARK_FACTS,
  needsYou: NOBODY_WAITS,
  // An equal set keeps the old one, so a re-read that changed nothing
  // re-renders no row.
  setNeedsYou: (sessionIds) =>
    set((state) => (sameMembers(state.needsYou, sessionIds) ? state : { needsYou: sessionIds })),
  leaseEdge: (edge, openSessionId) => set((state) => applyLeaseEdge(state, edge, openSessionId)),
  workingSnapshot: (snapshot, openSessionId) =>
    set((state) => applyWorkingSnapshot(state, snapshot, openSessionId)),
  seen: (sessionId) => set((state) => markSeen(state, sessionId)),
  reset: () => set({ ...NO_CHAT_MARK_FACTS, needsYou: NOBODY_WAITS }),
}));
