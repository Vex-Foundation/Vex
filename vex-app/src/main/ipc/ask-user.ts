/**
 * vex.askUser.* - the question card's channels.
 *
 * `list` and `listPending` read `ask_user_requests` (one session's questions
 * for the transcript; every waiting question for Needs you). `answer` and
 * `skip` settle a question through the engine's ask-user resume, which:
 *
 *   - re-reads the STORED questions and checks the answers against them, so
 *     nothing the renderer or the model sends is trusted on its own;
 *   - writes the call's one tool result by compare-and-set, so a double click
 *     or a submit racing the expiry sweep writes nothing twice;
 *   - never writes an approval, never sets `approved`, never raises a card.
 *
 * The click is answered as soon as the result is written. The turn it wakes
 * runs after, in the background, under the session lease.
 *
 * `answer` continues an agent turn, so it is execution-gated. `skip` is
 * exempt, like the launch form's `cancelAwaitingForm`: it moves toward "less is
 * running" and still records the user's decline, though it also resumes the
 * turn with that honest result.
 */

import { CH } from "@shared/ipc/channels.js";
import { err, ok, type Result, type VexError } from "@shared/ipc/result.js";
import {
  askUserAnswerInputSchema,
  askUserListInputSchema,
  askUserListPendingInputSchema,
  askUserListResultSchema,
  askUserRequestDtoSchema,
  askUserSettleResultSchema,
  askUserSkipInputSchema,
  type AskUserListResult,
  type AskUserRequestDto,
  type AskUserSettleResultDto,
} from "@shared/schemas/ask-user.js";
import { whenEngineDbReady } from "../database/engine-db-readiness.js";
import { log } from "../logger/index.js";
import { cancelledError, isAbortError } from "./cancel-helpers.js";
import { registerHandler, type HandlerContext } from "./register-handler.js";

function unexpectedError(correlationId: string): VexError {
  return {
    code: "internal.unexpected",
    domain: "askUser",
    message: "Unable to reach this question right now.",
    retryable: true,
    userActionable: false,
    redacted: true,
    correlationId,
  };
}

async function withEngine<T>(
  ctx: HandlerContext,
  label: string,
  run: () => Promise<T>,
): Promise<Result<T>> {
  try {
    await whenEngineDbReady({ signal: ctx.signal });
    return ok(await run());
  } catch (cause) {
    if (ctx.signal.aborted || isAbortError(cause)) {
      return err(cancelledError("askUser", ctx.requestId));
    }
    log.warn(`[ipc:vex:askUser:${label}] failed correlationId=${ctx.requestId}`, cause);
    return err(unexpectedError(ctx.requestId));
  }
}

type StoredRequest = Awaited<
  ReturnType<typeof import("@vex-agent/db/repos/ask-user-requests.js")["getById"]>
>;

/**
 * Map a stored row to the DTO. The questions are re-parsed with the engine's
 * own schema; a row that no longer parses is left out rather than shown.
 */
async function toDto(row: NonNullable<StoredRequest>): Promise<AskUserRequestDto | null> {
  const { parseAskUserQuestions } = await import("@vex-agent/tools/internal/ask-user/schema.js");
  const parsed = parseAskUserQuestions(row.questions);
  if (!parsed.ok) {
    log.warn(`[ipc:vex:askUser] stored questions unreadable requestId=${row.id}`);
    return null;
  }
  const dto = askUserRequestDtoSchema.safeParse({
    id: row.id,
    sessionId: row.sessionId,
    status: row.status,
    questions: parsed.questions.map((q) => ({
      header: q.header,
      question: q.question,
      multiSelect: q.multiSelect === true,
      options: (q.options ?? []).map((o) =>
        o.description === undefined ? { label: o.label } : { label: o.label, description: o.description }),
    })),
    answers: row.status === "answered" ? row.answers : null,
    expiresAt: row.expiresAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  });
  if (!dto.success) {
    log.warn(`[ipc:vex:askUser] row does not fit the DTO requestId=${row.id}`);
    return null;
  }
  return dto.data;
}

async function toDtos(rows: readonly NonNullable<StoredRequest>[]): Promise<AskUserListResult> {
  const requests: AskUserRequestDto[] = [];
  for (const row of rows) {
    const dto = await toDto(row);
    if (dto !== null) requests.push(dto);
  }
  return { requests };
}

/**
 * Every question the agent is waiting on, as `listPending` answers it. The
 * Needs you notifier reads the same answer, so it counts what the in-app
 * list counts. The caller waits for the engine database first.
 */
export async function readPendingQuestions(): Promise<AskUserListResult> {
  const repo = await import("@vex-agent/db/repos/ask-user-requests.js");
  return toDtos(await repo.listAllPending());
}

type Settle = typeof import("@vex-agent/engine/core/ask-user-resume.js");

/**
 * Settle, then wake the turn in the background. The continuation owns its
 * own lease, retries a busy session, and closes on every exit; a throw here is
 * logged, and the expiry sweep's recovery pass finds anything still owed.
 */
async function settleAndContinue(
  input: { readonly sessionId: string; readonly requestId: string },
  settle: (engine: Settle) => ReturnType<Settle["answerAskUser"]>,
  label: string,
): Promise<AskUserSettleResultDto> {
  const engine = await import("@vex-agent/engine/core/ask-user-resume.js");
  const result = await settle(engine);
  if (result.outcome !== "settled") return result;

  void engine
    .continueAskUserTurn({ requestId: input.requestId, sessionId: input.sessionId })
    .catch((cause: unknown) => {
      log.warn(`[ipc:vex:askUser:${label}] continuation failed requestId=${input.requestId}`, cause);
    });
  return { outcome: "settled" };
}

export function registerAskUserHandlers(): Array<() => void> {
  return [
    registerHandler({
      channel: CH.askUser.list,
      domain: "askUser",
      inputSchema: askUserListInputSchema,
      outputSchema: askUserListResultSchema,
      handle: (input, ctx): Promise<Result<AskUserListResult>> =>
        withEngine(ctx, "list", async () => {
          const repo = await import("@vex-agent/db/repos/ask-user-requests.js");
          return toDtos(await repo.listForSession(input.sessionId));
        }),
    }),

    registerHandler({
      channel: CH.askUser.listPending,
      domain: "askUser",
      inputSchema: askUserListPendingInputSchema,
      outputSchema: askUserListResultSchema,
      handle: (_input, ctx): Promise<Result<AskUserListResult>> =>
        withEngine(ctx, "listPending", readPendingQuestions),
    }),

    registerHandler({
      channel: CH.askUser.answer,
      domain: "askUser",
      inputSchema: askUserAnswerInputSchema,
      outputSchema: askUserSettleResultSchema,
      handle: (input, ctx): Promise<Result<AskUserSettleResultDto>> =>
        withEngine(ctx, "answer", () =>
          settleAndContinue(
            input,
            (engine) =>
              engine.answerAskUser({
                requestId: input.requestId,
                sessionId: input.sessionId,
                answers: input.answers,
              }),
            "answer",
          ),
        ),
    }),

    registerHandler({
      channel: CH.askUser.skip,
      domain: "askUser",
      inputSchema: askUserSkipInputSchema,
      outputSchema: askUserSettleResultSchema,
      handle: (input, ctx): Promise<Result<AskUserSettleResultDto>> =>
        withEngine(ctx, "skip", () =>
          settleAndContinue(
            input,
            (engine) => engine.skipAskUser({ requestId: input.requestId, sessionId: input.sessionId }),
            "skip",
          ),
        ),
    }),
  ];
}
