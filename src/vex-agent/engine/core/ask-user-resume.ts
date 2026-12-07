/**
 * Waking the agent after the user answered, or skipped, a question it asked.
 *
 * `user-form-runtime.ts` owns the mechanics (append the result and stamp the
 * owning record in one transaction, dispatch the session turn under a lease,
 * close the continuation). This module is the question-shaped orchestration
 * over them, in two halves, because the user's click must be answered at once
 * and the turn it wakes can run for minutes:
 *
 *   1. SETTLE (`answerAskUser`, `skipAskUser`). One transaction, under the
 *      session control lock: append the tool result, move the row out of
 *      `pending` by compare-and-set, and stamp the result on the row. A second
 *      submit, a double click, a skip racing the expiry sweep: whoever loses the
 *      compare-and-set throws, the append rolls back with it, and the caller
 *      hears `already_settled`. Exactly one result per call.
 *   2. CONTINUE (`continueAskUserTurn`). Claim the session lease, run the
 *      stop-gated turn (the setup runner when the mission is still in setup),
 *      then close: retire any Stop, mark the turn consumed, release the lease.
 *      A busy lease arms a short retry ladder; the durable floor finds any row
 *      left settled but unconsumed.
 *
 * ANSWERS ARE REBUILT FROM THE STORED ROW. The questions come from
 * `ask_user_requests`, never from the caller, and the submitted answers are
 * checked against them (`checkAnswers`) before anything is written. Whatever
 * the model put in an `answers` field was dropped when the call was parsed.
 *
 * NOTHING HERE IS AN APPROVAL. This module writes no `approval_intents` row,
 * never sets `context.approved`, never touches `paused_approval`, and does not
 * reach the approval resume. Every result the model reads ends with
 * "This is not approval of any action." An action the answer leads to still
 * raises its own card in a Restricted session.
 */

import type { PoolClient } from "pg";

import logger from "@utils/logger.js";

import { withTransaction } from "../../db/client.js";
import * as askUserRequestsRepo from "../../db/repos/ask-user-requests.js";
import type {
  AskUserRequest,
  AskUserRequestStatus,
  AskUserSettlement,
} from "../../db/repos/ask-user-requests.js";
import {
  NOT_AN_APPROVAL,
  answersText,
  checkAnswers,
  type AskUserAnswerRefusal,
} from "../../tools/internal/ask-user/answers.js";
import { parseAskUserQuestions } from "../../tools/internal/ask-user/schema.js";
import { emitAskUserSettled } from "../runtime/ask-user-bus.js";
import {
  closeUserFormContinuation,
  commitUserFormToolResult,
  dispatchSessionContinuation,
  type UserFormContinuationRef,
} from "./user-form-runtime.js";

export interface AskUserTarget {
  readonly requestId: string;
  /** Every read is session-scoped, so a resume never reaches across sessions. */
  readonly sessionId: string;
}

export type AskUserSettleResult =
  | { readonly outcome: "settled"; readonly request: AskUserRequest }
  | { readonly outcome: "not_found" }
  /** Answered, skipped, expired or dismissed already. Never retryable. */
  | { readonly outcome: "already_settled" }
  | {
      readonly outcome: "invalid_answers";
      readonly reason: AskUserAnswerRefusal | "stored_questions_unreadable";
      readonly questionIndex: number | null;
    };

export type AskUserTurnOutcome =
  | "resumed"
  /** Another runner holds the session; a retry is armed. */
  | "busy"
  | "already_consumed"
  | "not_found"
  /** The row has no result yet, so there is nothing for a turn to read. */
  | "no_result"
  /** The turn threw. It is closed anyway, so it is not retried forever. */
  | "turn_failed";

// ── Results the model reads ─────────────────────────────────────

const SKIPPED_OUTPUT =
  "The user skipped your questions without answering. "
  + "Go on without the answers, or ask in plain text if you cannot. "
  + "Do not ask the same questions again on this turn. "
  + NOT_AN_APPROVAL;

const EXPIRED_OUTPUT =
  "Your questions expired: the user did not answer within 24 hours. "
  + "Do not assume an answer. Ask again only if the user comes back to this. "
  + NOT_AN_APPROVAL;

const DISMISSED_BY_MISSION_START_OUTPUT =
  "The user did not answer your questions and started the mission instead. "
  + "Do not assume an answer; follow the accepted mission contract. "
  + NOT_AN_APPROVAL;

const DISMISSED_BY_MESSAGE_OUTPUT =
  "The user did not answer your questions and typed a message instead. "
  + "Their message follows: read it as their reply. "
  + NOT_AN_APPROVAL;

/**
 * The result for a question that settled without answers. Each sentence says
 * what the user did, so the model neither retries in a loop nor claims a
 * choice the user never made.
 */
export function askUserUnansweredOutput(
  status: Exclude<AskUserRequestStatus, "pending" | "answered">,
): string {
  switch (status) {
    case "skipped":
      return SKIPPED_OUTPUT;
    case "expired":
      return EXPIRED_OUTPUT;
    case "dismissed_by_message":
      return DISMISSED_BY_MESSAGE_OUTPUT;
    default: {
      const unreachable: never = status;
      throw new Error(`ask-user-resume: unknown status ${String(unreachable)}`);
    }
  }
}

// ── Settle ──────────────────────────────────────────────────────

/** Thrown inside the settle transaction to roll the append back. Never escapes. */
class AlreadySettledError extends Error {
  constructor() {
    super("ask_user_requests: this question is no longer pending");
    this.name = "AlreadySettledError";
  }
}

function refForRow(row: AskUserRequest): UserFormContinuationRef {
  // A question is never asked inside a running mission (the handler refuses
  // there), so there is no run to park or claim: a session continuation.
  return { sessionId: row.sessionId, missionRunId: null, toolCallId: row.toolCallId };
}

/**
 * The one settle transaction. The output is computed BEFORE it from the stored
 * row, because the questions never change after the row is written; the
 * compare-and-set inside it is what decides who writes the call's result.
 */
async function settleWithResult(
  row: AskUserRequest,
  settlement: AskUserSettlement,
  output: string,
): Promise<AskUserSettleResult> {
  let settled: AskUserRequest | null = null;
  const stamp = async (client: PoolClient, resultMessageId: number): Promise<void> => {
    settled = await askUserRequestsRepo.settleIfPendingWith(
      client,
      row.id,
      row.sessionId,
      settlement,
    );
    if (settled === null) throw new AlreadySettledError();
    const stamped = await askUserRequestsRepo.stampResultMessageWith(
      client,
      row.id,
      row.sessionId,
      resultMessageId,
    );
    if (!stamped) throw new AlreadySettledError();
  };

  try {
    await commitUserFormToolResult({
      ref: refForRow(row),
      success: settlement.status === "answered",
      output,
      stamp,
    });
  } catch (err) {
    if (err instanceof AlreadySettledError) return { outcome: "already_settled" };
    throw err;
  }

  const request = settled as AskUserRequest | null;
  if (request === null) return { outcome: "already_settled" };
  // Emit-after-commit, per the bus contract: the windows re-read the row.
  emitAskUserSettled({ sessionId: row.sessionId, requestId: row.id });
  return { outcome: "settled", request };
}

async function readPending(
  target: AskUserTarget,
): Promise<AskUserRequest | AskUserSettleResult> {
  const row = await askUserRequestsRepo.getById(target.requestId, target.sessionId);
  if (row === null) return { outcome: "not_found" };
  if (row.status !== "pending") return { outcome: "already_settled" };
  return row;
}

function isRow(value: AskUserRequest | AskUserSettleResult): value is AskUserRequest {
  return !("outcome" in value);
}

/**
 * Record the user's answers as the call's one result. The answers are checked
 * against the STORED questions; nothing is written when they do not fit.
 */
export async function answerAskUser(
  input: AskUserTarget & { readonly answers: unknown },
): Promise<AskUserSettleResult> {
  const row = await readPending(input);
  if (!isRow(row)) return row;

  const questions = parseAskUserQuestions(row.questions);
  if (!questions.ok) {
    logger.warn("engine.ask_user.stored_questions_unreadable", {
      requestId: row.id,
      sessionId: row.sessionId,
    });
    return { outcome: "invalid_answers", reason: "stored_questions_unreadable", questionIndex: null };
  }
  const check = checkAnswers(questions.questions, input.answers);
  if (!check.ok) {
    return { outcome: "invalid_answers", reason: check.reason, questionIndex: check.questionIndex };
  }

  return settleWithResult(
    row,
    { status: "answered", answers: check.answers },
    answersText(questions.questions, check.answers),
  );
}

/** Record that the user skipped the question, as the call's one result. */
export async function skipAskUser(input: AskUserTarget): Promise<AskUserSettleResult> {
  const row = await readPending(input);
  if (!isRow(row)) return row;
  return settleWithResult(row, { status: "skipped" }, askUserUnansweredOutput("skipped"));
}

/**
 * Record that the question expired unanswered, as the call's one result. Called
 * by the expiry sweep for an overdue row; a compare-and-set miss means the user
 * answered or skipped in the same instant, and that settlement stands.
 */
export async function expireAskUser(input: AskUserTarget): Promise<AskUserSettleResult> {
  const row = await readPending(input);
  if (!isRow(row)) return row;
  return settleWithResult(row, { status: "expired" }, askUserUnansweredOutput("expired"));
}

// ── Dismiss: the user moved on ──────────────────────────────────

/** What the user did instead of answering. */
export type AskUserDismissal = "message" | "mission_start";

export type AskUserDismissResult =
  | { readonly outcome: "none_pending" }
  | { readonly outcome: "dismissed"; readonly requestId: string }
  /** Answered or skipped a moment earlier; that settlement stands. */
  | { readonly outcome: "already_settled"; readonly requestId: string };

/**
 * Settle the session's pending question as `dismissed_by_message`, because the
 * user typed a message (or started the mission) instead of answering.
 *
 * ONE transaction: the honest result is appended, the row is settled and
 * stamped, and the continuation is marked consumed. It runs BEFORE the user's
 * message is written, so the call's result sits ahead of the message and the
 * transcript needs no placeholder. No continuation turn is dispatched: the
 * turn the user's own message starts is the one that reads the result.
 */
export async function dismissAskUserByMessage(
  sessionId: string,
  by: AskUserDismissal,
): Promise<AskUserDismissResult> {
  const row = await askUserRequestsRepo.getPendingForSession(sessionId);
  if (row === null) return { outcome: "none_pending" };

  const output = by === "mission_start"
    ? DISMISSED_BY_MISSION_START_OUTPUT
    : askUserUnansweredOutput("dismissed_by_message");

  try {
    await commitUserFormToolResult({
      ref: refForRow(row),
      success: false,
      output,
      stamp: async (client, resultMessageId) => {
        const settled = await askUserRequestsRepo.settleIfPendingWith(
          client,
          row.id,
          row.sessionId,
          { status: "dismissed_by_message" },
        );
        if (settled === null) throw new AlreadySettledError();
        const stamped = await askUserRequestsRepo.stampResultMessageWith(
          client,
          row.id,
          row.sessionId,
          resultMessageId,
        );
        if (!stamped) throw new AlreadySettledError();
        await askUserRequestsRepo.markResumeConsumedWith(client, row.id, row.sessionId);
      },
    });
  } catch (err) {
    if (err instanceof AlreadySettledError) {
      return { outcome: "already_settled", requestId: row.id };
    }
    throw err;
  }

  emitAskUserSettled({ sessionId: row.sessionId, requestId: row.id });
  logger.info("engine.ask_user.dismissed", { sessionId, requestId: row.id, by });
  return { outcome: "dismissed", requestId: row.id };
}

// ── Continue ────────────────────────────────────────────────────

/**
 * Backoff ladder for a continuation that lost the lease race, the same shape as
 * the launch form's. Short on purpose: anything longer is the durable floor's
 * job (`listOutstandingResumes`), not a polling loop's.
 */
const BUSY_RETRY_DELAYS_MS = [2_000, 5_000, 15_000] as const;

/** Requests with a retry ladder already armed in this process. */
const retryingRequests = new Set<string>();

/**
 * Run the turn a settled question's result exists for, once, and close it.
 *
 * The turn is guarded by the row: under the lease, just before the model call,
 * an already-consumed row runs no model turn. That is what keeps the durable
 * floor and an in-process continuation from running the same turn twice.
 */
export async function continueAskUserTurn(target: AskUserTarget): Promise<AskUserTurnOutcome> {
  const row = await askUserRequestsRepo.getById(target.requestId, target.sessionId);
  if (row === null) return "not_found";
  if (row.resumeConsumedAt !== null) return "already_consumed";
  if (row.status === "pending" || row.resultMessageId === null) return "no_result";
  if (row.status === "dismissed_by_message") {
    // The user's own message runs the turn that reads this result; no
    // continuation is owed. Normally consumed in the dismissal's transaction,
    // so this only closes a row that somehow was not.
    await withTransaction((client) =>
      askUserRequestsRepo.markResumeConsumedWith(client, row.id, row.sessionId),
    );
    return "already_consumed";
  }

  const ref = refForRow(row);
  const ownerId = `ask-user-${row.id}`;
  const claimTurn = async (): Promise<boolean> => {
    const latest = await askUserRequestsRepo.getById(row.id, row.sessionId);
    return latest !== null && latest.resumeConsumedAt === null;
  };

  const consume = async (client: PoolClient): Promise<void> => {
    const recorded = await askUserRequestsRepo.markResumeConsumedWith(client, row.id, row.sessionId);
    if (!recorded) {
      logger.info("engine.ask_user.resume_already_consumed", {
        requestId: row.id,
        sessionId: row.sessionId,
      });
    }
  };

  let dispatched: Awaited<ReturnType<typeof dispatchSessionContinuation>>;
  try {
    dispatched = await dispatchSessionContinuation(ref, ownerId, "ask_user_resume", claimTurn);
  } catch (err) {
    // The dispatch released its lease before rethrowing. Close anyway: the
    // result is in the transcript, and a turn that failed (a provider outage,
    // say) must not be retried on every sweep. The user's next message runs a
    // fresh turn that reads the result.
    logger.warn("engine.ask_user.turn_failed", {
      requestId: row.id,
      sessionId: row.sessionId,
      error: err instanceof Error ? err.message : String(err),
    });
    await closeUserFormContinuation({ sessionId: row.sessionId, leaseHandle: null, consume });
    return "turn_failed";
  }

  if (dispatched.kind === "lease_busy") {
    armBusyRetry(target);
    return "busy";
  }

  await closeUserFormContinuation({
    sessionId: row.sessionId,
    leaseHandle: dispatched.leaseHandle,
    consume,
  });
  return "resumed";
}

function armBusyRetry(target: AskUserTarget): void {
  if (retryingRequests.has(target.requestId)) return;
  retryingRequests.add(target.requestId);

  void (async () => {
    try {
      for (const delayMs of BUSY_RETRY_DELAYS_MS) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        const retry = await continueAskUserTurn(target).catch((err: unknown) => {
          logger.warn("engine.ask_user.retry_failed", {
            requestId: target.requestId,
            error: err instanceof Error ? err.message : String(err),
          });
          return "busy" as const;
        });
        if (retry !== "busy") return;
      }
      logger.warn("engine.ask_user.retry_exhausted", {
        requestId: target.requestId,
        sessionId: target.sessionId,
      });
    } finally {
      retryingRequests.delete(target.requestId);
    }
  })();
}

/** Test seam: forget armed retry ladders. */
export function __resetAskUserRetriesForTests(): void {
  retryingRequests.clear();
}
