/**
 * The chats list's marks, wired (docs/design/H3-DESKTOP.md section 1.4; the
 * rules are `chat-marks.ts`):
 *
 *   - `ChatMarksSync`, mounted ONCE per window by the title bar
 *     (`RunningHead`), beside the approvals' sync: it takes every session's
 *     lease edge from `EV.engine.controlState` (the event is a broadcast, so
 *     a chat replying in the background is heard like the open one), reads
 *     `runtime.listWorking` once and every `WORKING_SESSIONS_POLL_MS` as the
 *     net, and marks the open chat's reply seen. It lives above the mode
 *     dispatch, so the chats panel, which mounts only while open, never
 *     misses an edge.
 *     It also writes which sessions something waits in, from the two Needs
 *     you reads already in the cache (the app-wide approvals and the waiting
 *     questions), so nothing here adds a read of its own for them.
 *   - `useChatRowMarks`, read by the chats column and the chats panel: one
 *     mark per session id, from the store alone.
 */

import { useCallback, useEffect } from "react";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import type { Result } from "@shared/ipc/result.js";
import type { RuntimeWorkingSessionsDto } from "@shared/schemas/runtime.js";
import { usePendingApprovalsAll } from "../../lib/api/approvals.js";
import { usePendingQuestions } from "../../lib/api/ask-user.js";
import { runtimeKeys } from "../../lib/api/queryKeys.js";
import { useChatMarksStore } from "../../stores/chatMarksStore.js";
import { useUiStore } from "../../stores/uiStore.js";
import { chatRowMarkOf, needsYouSessionIdsOf, type ChatRowMark } from "./chat-marks.js";

/**
 * The net under a missed lease edge: a push dropped at the preload gate, or
 * one sent while no window listened. Every claim and every release already
 * pushes, so this only bounds how long a missed one can show.
 */
export const WORKING_SESSIONS_POLL_MS = 60_000;

interface WorkingRead {
  readonly result: Result<RuntimeWorkingSessionsDto>;
  /** When the read was asked for: a push at or after it is fresher. */
  readonly readAt: number;
}

function useWorkingSessionsRead(): UseQueryResult<WorkingRead> {
  return useQuery({
    queryKey: runtimeKeys.working(),
    queryFn: async (): Promise<WorkingRead> => {
      const readAt = Date.now();
      const result = await window.vex.runtime.listWorking({});
      return { result, readAt };
    },
    staleTime: 2_000,
    refetchInterval: WORKING_SESSIONS_POLL_MS,
    // A local database read behind IPC: the network's state says nothing
    // about it (the approvals' `LOCAL_IPC` reason).
    networkMode: "always",
    retry: 0,
  });
}

/** The live sync, with no pixels. Mount it once, above the mode dispatch. */
export function ChatMarksSync(): null {
  const read = useWorkingSessionsRead();
  const openSessionId = useUiStore((state) => state.activeSessionId);

  useEffect(
    () =>
      window.vex.engine.onControlState((event) => {
        useChatMarksStore.getState().leaseEdge(
          { sessionId: event.sessionId, leaseActive: event.leaseActive, at: Date.now() },
          useUiStore.getState().activeSessionId,
        );
      }),
    [],
  );

  const data = read.data;
  useEffect(() => {
    if (data === undefined || !data.result.ok) return;
    useChatMarksStore.getState().workingSnapshot(
      { sessionIds: data.result.data.sessionIds, readAt: data.readAt },
      useUiStore.getState().activeSessionId,
    );
  }, [data]);

  useEffect(() => {
    useChatMarksStore.getState().seen(openSessionId);
  }, [openSessionId]);

  const approvals = usePendingApprovalsAll().data;
  const questions = usePendingQuestions().data;
  useEffect(() => {
    useChatMarksStore.getState().setNeedsYou(
      needsYouSessionIdsOf(
        approvals !== undefined && approvals.ok ? approvals.data : null,
        questions !== undefined && questions.ok ? questions.data.requests : null,
      ),
    );
  }, [approvals, questions]);

  return null;
}

/** Each chat's mark, by session id. */
export function useChatRowMarks(): (sessionId: string) => ChatRowMark {
  const working = useChatMarksStore((state) => state.working);
  const unseen = useChatMarksStore((state) => state.unseen);
  const needsYou = useChatMarksStore((state) => state.needsYou);
  return useCallback(
    (sessionId: string) =>
      chatRowMarkOf({
        needsYou: needsYou.has(sessionId),
        working: working.has(sessionId),
        unseen: unseen.has(sessionId),
      }),
    [needsYou, working, unseen],
  );
}
