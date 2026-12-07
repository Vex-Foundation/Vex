/**
 * Ask-user: the renderer half of the `vex:askUser:*` contract.
 *
 * Two reads and two writes. `useSessionQuestions` drives the question card and
 * the transcript rows; `usePendingQuestions` drives Needs you. `answerQuestion`
 * and `skipQuestion` settle a question; main checks the answers against the
 * STORED row and the turn resumes there. An answer is never an approval.
 *
 * Every wire type is the shared schema's inferred type. A refusal
 * (`already_settled`, `invalid_answers`, ...) is a value inside an ok Result;
 * an IPC error means the database could not be reached.
 *
 * Live sync is global on purpose: Needs you lists questions from every
 * session, so a question asked in a background session must surface.
 */

import { useEffect } from "react";
import { useQuery, useQueryClient, type QueryClient, type UseQueryResult } from "@tanstack/react-query";

import type { Result } from "@shared/ipc/result.js";
import type {
  AskUserAnswerDto,
  AskUserListResult,
  AskUserRequestDto,
  AskUserSettleResultDto,
} from "@shared/schemas/ask-user.js";
import type { AskUserBridge } from "@shared/types/bridge/agent/ask-user.js";
import { askUserKeys } from "./queryKeys.js";

/** A slow safety poll; the push is what makes the card appear at once. */
export const ASK_USER_POLL_MS = 30_000;

/**
 * The preload domain, or `null` when the running preload predates it, so the
 * shell renders without questions instead of throwing.
 */
function askUserBridge(): AskUserBridge | null {
  return window.vex?.askUser ?? null;
}

const UNAVAILABLE: Result<AskUserListResult> = { ok: true, data: { requests: [] } };

export function useSessionQuestions(
  sessionId: string | null,
): UseQueryResult<Result<AskUserListResult>> {
  return useQuery({
    queryKey: askUserKeys.session(sessionId ?? ""),
    queryFn: async () => {
      const bridge = askUserBridge();
      if (bridge === null || sessionId === null) return UNAVAILABLE;
      return bridge.list({ sessionId });
    },
    enabled: sessionId !== null,
    refetchInterval: ASK_USER_POLL_MS,
    retry: 0,
  });
}

export function usePendingQuestions(): UseQueryResult<Result<AskUserListResult>> {
  return useQuery({
    queryKey: askUserKeys.pending(),
    queryFn: async () => {
      const bridge = askUserBridge();
      if (bridge === null) return UNAVAILABLE;
      return bridge.listPending();
    },
    refetchInterval: ASK_USER_POLL_MS,
    retry: 0,
  });
}

/** The session's waiting question, or `null`. At most one waits per session. */
export function pendingQuestionOf(
  result: Result<AskUserListResult> | undefined,
): AskUserRequestDto | null {
  if (result === undefined || !result.ok) return null;
  return result.data.requests.find((request) => request.status === "pending") ?? null;
}

export function invalidateQuestions(queryClient: QueryClient, sessionId?: string): Promise<void> {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: askUserKeys.pending() }),
    queryClient.invalidateQueries({
      queryKey: sessionId === undefined ? askUserKeys.all : askUserKeys.session(sessionId),
    }),
  ]).then(() => undefined);
}

const NO_BRIDGE: Result<AskUserSettleResultDto> = {
  ok: false,
  error: {
    code: "internal.unexpected",
    domain: "askUser",
    message: "Questions are not available in this build.",
    retryable: false,
    userActionable: false,
    redacted: true,
    correlationId: "renderer",
  },
};

/** Send the user's answers. The question re-reads whatever the outcome. */
export async function answerQuestion(
  queryClient: QueryClient,
  input: { readonly sessionId: string; readonly requestId: string; readonly answers: readonly AskUserAnswerDto[] },
): Promise<Result<AskUserSettleResultDto>> {
  const bridge = askUserBridge();
  if (bridge === null) return NO_BRIDGE;
  const result = await bridge.answer({
    sessionId: input.sessionId,
    requestId: input.requestId,
    answers: [...input.answers],
  });
  await invalidateQuestions(queryClient, input.sessionId);
  return result;
}

/** Decline the question. The turn resumes with that honest result. */
export async function skipQuestion(
  queryClient: QueryClient,
  input: { readonly sessionId: string; readonly requestId: string },
): Promise<Result<AskUserSettleResultDto>> {
  const bridge = askUserBridge();
  if (bridge === null) return NO_BRIDGE;
  const result = await bridge.skip({ sessionId: input.sessionId, requestId: input.requestId });
  await invalidateQuestions(queryClient, input.sessionId);
  return result;
}

/**
 * Mounted once in the app shell: re-read the asked session's questions and the
 * pending list whenever main says a question was asked or settled. The event
 * carries ids only; nothing is rebuilt from it.
 */
export function useAskUserLiveSync(): void {
  const queryClient = useQueryClient();
  useEffect(() => {
    const bridge = askUserBridge();
    if (bridge === null || typeof bridge.onChanged !== "function") return;
    const off = bridge.onChanged((event) => {
      void invalidateQuestions(queryClient, event.sessionId);
    });
    return () => {
      off();
    };
  }, [queryClient]);
}
