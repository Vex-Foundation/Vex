/**
 * Answer or skip a question and resume the same turn.
 *
 * What must hold:
 *   - the answers are checked against the STORED questions, and nothing is
 *     written when they do not fit;
 *   - the settle, the transcript row and the result stamp commit together, and
 *     a loser of the compare-and-set writes no second result;
 *   - every result says it is not an approval, and nothing here reaches the
 *     approval path;
 *   - the continuation runs once, under a lease, and always closes.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

const getById = vi.fn();
const getPendingForSession = vi.fn();
const settleIfPendingWith = vi.fn();
const stampResultMessageWith = vi.fn();
const markResumeConsumedWith = vi.fn();
const commitUserFormToolResult = vi.fn();
const dispatchSessionContinuation = vi.fn();
const closeUserFormContinuation = vi.fn();
const emitAskUserSettled = vi.fn();

vi.mock("@vex-agent/db/repos/ask-user-requests.js", () => ({
  getById,
  getPendingForSession,
  settleIfPendingWith,
  stampResultMessageWith,
  markResumeConsumedWith,
}));
vi.mock("@vex-agent/engine/core/user-form-runtime.js", () => ({
  commitUserFormToolResult,
  dispatchSessionContinuation,
  closeUserFormContinuation,
}));
vi.mock("@vex-agent/engine/runtime/ask-user-bus.js", () => ({ emitAskUserSettled }));
vi.mock("@vex-agent/db/client.js", () => ({
  withTransaction: async (fn: (c: unknown) => Promise<unknown>) => fn(CLIENT),
}));
vi.mock("@utils/logger.js", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

const {
  answerAskUser,
  skipAskUser,
  continueAskUserTurn,
  dismissAskUserByMessage,
  expireAskUser,
  askUserUnansweredOutput,
  __resetAskUserRetriesForTests,
} = await import("@vex-agent/engine/core/ask-user-resume.js");

const QUESTIONS = [
  {
    header: "Chain",
    question: "Which chain should I use?",
    options: [{ label: "Base" }, { label: "Solana" }],
  },
  {
    header: "Tokens",
    question: "Which tokens should I watch?",
    multiSelect: true,
    options: [{ label: "ETH" }, { label: "SOL" }, { label: "BTC" }],
  },
];

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: "q1",
    sessionId: "s1",
    toolCallId: "call_1",
    questions: QUESTIONS,
    status: "pending",
    answers: null,
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
    resultMessageId: null,
    resumeConsumedAt: null,
    createdAt: "2026-12-07T00:00:00.000Z",
    updatedAt: "2026-12-07T00:00:00.000Z",
    ...overrides,
  };
}

const CLIENT = { query: vi.fn() };
const VALID = [{ selected: ["Base"] }, { selected: ["ETH", "SOL"], other: "and ARB" }];

beforeEach(() => {
  vi.clearAllMocks();
  __resetAskUserRetriesForTests();
  getById.mockResolvedValue(row());
  getPendingForSession.mockResolvedValue(row());
  settleIfPendingWith.mockImplementation(async (_c: unknown, id: string, sessionId: string, s: { status: string }) =>
    row({ id, sessionId, status: s.status }),
  );
  stampResultMessageWith.mockResolvedValue(true);
  markResumeConsumedWith.mockResolvedValue(true);
  // The real commit runs the stamp on its transaction after the append; a
  // throwing stamp rolls the append back and the error propagates.
  commitUserFormToolResult.mockImplementation(
    async (input: { stamp: (c: unknown, id: number) => Promise<void> }) => input.stamp(CLIENT, 77),
  );
  dispatchSessionContinuation.mockResolvedValue({ kind: "dispatched", leaseHandle: { ownerId: "o" } });
  closeUserFormContinuation.mockImplementation(
    async (input: { consume: (c: unknown) => Promise<void> }) => input.consume(CLIENT),
  );
});

describe("answer", () => {
  it("settles, writes one result for the original call and stamps it, in one commit", async () => {
    const result = await answerAskUser({ requestId: "q1", sessionId: "s1", answers: VALID });

    expect(result.outcome).toBe("settled");
    expect(commitUserFormToolResult).toHaveBeenCalledTimes(1);
    const commit = commitUserFormToolResult.mock.calls[0]![0] as {
      ref: Record<string, unknown>; success: boolean; output: string;
    };
    expect(commit.ref).toEqual({ sessionId: "s1", missionRunId: null, toolCallId: "call_1" });
    expect(commit.success).toBe(true);
    expect(commit.output).toContain('"Base"');
    expect(commit.output).toContain('"and ARB"');
    expect(commit.output.endsWith("This is not approval of any action.")).toBe(true);
    expect(settleIfPendingWith).toHaveBeenCalledWith(CLIENT, "q1", "s1", {
      status: "answered",
      answers: VALID,
    });
    expect(stampResultMessageWith).toHaveBeenCalledWith(CLIENT, "q1", "s1", 77);
    expect(emitAskUserSettled).toHaveBeenCalledWith({ sessionId: "s1", requestId: "q1" });
  });

  it("checks the answers against the STORED questions and writes nothing when they do not fit", async () => {
    const result = await answerAskUser({
      requestId: "q1",
      sessionId: "s1",
      answers: [{ selected: ["Arbitrum"] }, { selected: ["ETH"] }],
    });

    expect(result).toEqual({ outcome: "invalid_answers", reason: "unknown_label", questionIndex: 0 });
    expect(commitUserFormToolResult).not.toHaveBeenCalled();
    expect(emitAskUserSettled).not.toHaveBeenCalled();
  });

  it("refuses several picks on a single-pick question", async () => {
    const result = await answerAskUser({
      requestId: "q1",
      sessionId: "s1",
      answers: [{ selected: ["Base", "Solana"] }, { selected: ["ETH"] }],
    });

    expect(result).toMatchObject({ outcome: "invalid_answers", reason: "several_picks_on_single" });
    expect(commitUserFormToolResult).not.toHaveBeenCalled();
  });

  it("refuses an unreadable stored row instead of trusting the caller", async () => {
    getById.mockResolvedValue(row({ questions: [{ header: "x" }] }));

    const result = await answerAskUser({ requestId: "q1", sessionId: "s1", answers: VALID });

    expect(result).toMatchObject({ outcome: "invalid_answers", reason: "stored_questions_unreadable" });
    expect(commitUserFormToolResult).not.toHaveBeenCalled();
  });

  it("a second submit loses the compare-and-set and writes no second result", async () => {
    settleIfPendingWith.mockResolvedValue(null);

    const result = await answerAskUser({ requestId: "q1", sessionId: "s1", answers: VALID });

    expect(result).toEqual({ outcome: "already_settled" });
    // The stamp threw inside the commit, so the append rolled back with it.
    expect(stampResultMessageWith).not.toHaveBeenCalled();
    expect(emitAskUserSettled).not.toHaveBeenCalled();
  });

  it("a row that already carries a result refuses the stamp and rolls back", async () => {
    stampResultMessageWith.mockResolvedValue(false);

    const result = await answerAskUser({ requestId: "q1", sessionId: "s1", answers: VALID });

    expect(result).toEqual({ outcome: "already_settled" });
    expect(emitAskUserSettled).not.toHaveBeenCalled();
  });

  it("an already settled row is refused before anything is written", async () => {
    getById.mockResolvedValue(row({ status: "expired" }));

    expect(await answerAskUser({ requestId: "q1", sessionId: "s1", answers: VALID })).toEqual({
      outcome: "already_settled",
    });
    expect(commitUserFormToolResult).not.toHaveBeenCalled();
  });

  it("reads the row session-scoped and reports an unknown one", async () => {
    getById.mockResolvedValue(null);

    expect(await answerAskUser({ requestId: "q1", sessionId: "other", answers: VALID })).toEqual({
      outcome: "not_found",
    });
    expect(getById).toHaveBeenCalledWith("q1", "other");
  });

  it("propagates an unexpected database error instead of calling it settled", async () => {
    commitUserFormToolResult.mockRejectedValue(new Error("db down"));

    await expect(answerAskUser({ requestId: "q1", sessionId: "s1", answers: VALID })).rejects.toThrow(
      "db down",
    );
    expect(emitAskUserSettled).not.toHaveBeenCalled();
  });
});

describe("skip", () => {
  it("settles as skipped with an honest result that is not an approval", async () => {
    const result = await skipAskUser({ requestId: "q1", sessionId: "s1" });

    expect(result.outcome).toBe("settled");
    const commit = commitUserFormToolResult.mock.calls[0]![0] as { success: boolean; output: string };
    expect(commit.success).toBe(false);
    expect(commit.output).toContain("skipped");
    expect(commit.output.endsWith("This is not approval of any action.")).toBe(true);
    expect(settleIfPendingWith).toHaveBeenCalledWith(CLIENT, "q1", "s1", { status: "skipped" });
  });

  it("every unanswered result says it is not an approval", () => {
    for (const status of ["skipped", "expired", "dismissed_by_message"] as const) {
      expect(askUserUnansweredOutput(status).endsWith("This is not approval of any action.")).toBe(true);
    }
  });
});

describe("expire", () => {
  it("settles as expired with an honest result that is not an approval", async () => {
    const result = await expireAskUser({ requestId: "q1", sessionId: "s1" });

    expect(result.outcome).toBe("settled");
    const commit = commitUserFormToolResult.mock.calls[0]![0] as { success: boolean; output: string };
    expect(commit.success).toBe(false);
    expect(commit.output).toContain("expired");
    expect(commit.output.endsWith("This is not approval of any action.")).toBe(true);
    expect(settleIfPendingWith).toHaveBeenCalledWith(CLIENT, "q1", "s1", { status: "expired" });
  });

  it("an answer racing the expiry wins once: the expiry writes nothing", async () => {
    settleIfPendingWith.mockResolvedValue(null);

    expect(await expireAskUser({ requestId: "q1", sessionId: "s1" })).toEqual({ outcome: "already_settled" });
    expect(stampResultMessageWith).not.toHaveBeenCalled();
  });
});

describe("dismissed by a typed message", () => {
  it("settles, appends the result, stamps it and marks the turn consumed in one commit, with no dispatch", async () => {
    const result = await dismissAskUserByMessage("s1", "message");

    expect(result).toEqual({ outcome: "dismissed", requestId: "q1" });
    expect(getPendingForSession).toHaveBeenCalledWith("s1");
    const commit = commitUserFormToolResult.mock.calls[0]![0] as {
      ref: Record<string, unknown>; success: boolean; output: string;
    };
    expect(commit.ref).toEqual({ sessionId: "s1", missionRunId: null, toolCallId: "call_1" });
    expect(commit.success).toBe(false);
    expect(commit.output).toContain("typed a message instead");
    expect(commit.output.endsWith("This is not approval of any action.")).toBe(true);
    expect(settleIfPendingWith).toHaveBeenCalledWith(CLIENT, "q1", "s1", { status: "dismissed_by_message" });
    expect(stampResultMessageWith).toHaveBeenCalledWith(CLIENT, "q1", "s1", 77);
    expect(markResumeConsumedWith).toHaveBeenCalledWith(CLIENT, "q1", "s1");
    // The user's own message starts the next turn; nothing is dispatched here.
    expect(dispatchSessionContinuation).not.toHaveBeenCalled();
    expect(emitAskUserSettled).toHaveBeenCalledWith({ sessionId: "s1", requestId: "q1" });
  });

  it("says the user started the mission when that is what happened", async () => {
    await dismissAskUserByMessage("s1", "mission_start");

    const commit = commitUserFormToolResult.mock.calls[0]![0] as { output: string };
    expect(commit.output).toContain("started the mission instead");
    expect(commit.output.endsWith("This is not approval of any action.")).toBe(true);
  });

  it("does nothing when no question is waiting", async () => {
    getPendingForSession.mockResolvedValue(null);

    expect(await dismissAskUserByMessage("s1", "message")).toEqual({ outcome: "none_pending" });
    expect(commitUserFormToolResult).not.toHaveBeenCalled();
  });

  it("an answer that won the race stands: no second result, no consumption", async () => {
    settleIfPendingWith.mockResolvedValue(null);

    expect(await dismissAskUserByMessage("s1", "message")).toEqual({
      outcome: "already_settled",
      requestId: "q1",
    });
    expect(markResumeConsumedWith).not.toHaveBeenCalled();
    expect(emitAskUserSettled).not.toHaveBeenCalled();
  });
});

describe("continue", () => {
  const SETTLED = { status: "answered", resultMessageId: 77 };

  it("dispatches the session turn once, guarded by the row, then closes and marks it consumed", async () => {
    getById.mockResolvedValue(row(SETTLED));

    expect(await continueAskUserTurn({ requestId: "q1", sessionId: "s1" })).toBe("resumed");

    expect(dispatchSessionContinuation).toHaveBeenCalledTimes(1);
    const [ref, ownerId, scope, claimTurn] = dispatchSessionContinuation.mock.calls[0]! as [
      unknown, string, string, () => Promise<boolean>,
    ];
    expect(ref).toEqual({ sessionId: "s1", missionRunId: null, toolCallId: "call_1" });
    expect(ownerId).toBe("ask-user-q1");
    expect(scope).toBe("ask_user_resume");
    expect(await claimTurn()).toBe(true);
    getById.mockResolvedValueOnce(row({ ...SETTLED, resumeConsumedAt: "2026-12-07T00:00:00.000Z" }));
    expect(await claimTurn()).toBe(false);

    const close = closeUserFormContinuation.mock.calls[0]![0] as { sessionId: string; leaseHandle: unknown };
    expect(close.sessionId).toBe("s1");
    expect(close.leaseHandle).toEqual({ ownerId: "o" });
    expect(markResumeConsumedWith).toHaveBeenCalledWith(CLIENT, "q1", "s1");
  });

  it("runs no turn for a row without a result, or one already consumed", async () => {
    getById.mockResolvedValueOnce(row());
    expect(await continueAskUserTurn({ requestId: "q1", sessionId: "s1" })).toBe("no_result");
    getById.mockResolvedValueOnce(row({ ...SETTLED, resumeConsumedAt: "2026-12-07T00:00:00.000Z" }));
    expect(await continueAskUserTurn({ requestId: "q1", sessionId: "s1" })).toBe("already_consumed");
    getById.mockResolvedValueOnce(null);
    expect(await continueAskUserTurn({ requestId: "q1", sessionId: "s1" })).toBe("not_found");

    expect(dispatchSessionContinuation).not.toHaveBeenCalled();
  });

  it("a dismissed question owes no turn: it is closed without a dispatch", async () => {
    getById.mockResolvedValue(row({ status: "dismissed_by_message", resultMessageId: 77 }));

    expect(await continueAskUserTurn({ requestId: "q1", sessionId: "s1" })).toBe("already_consumed");
    expect(dispatchSessionContinuation).not.toHaveBeenCalled();
    expect(markResumeConsumedWith).toHaveBeenCalledWith(CLIENT, "q1", "s1");
  });

  it("a busy session is not consumed and arms a retry", async () => {
    vi.useFakeTimers();
    try {
      getById.mockResolvedValue(row(SETTLED));
      dispatchSessionContinuation.mockResolvedValueOnce({ kind: "lease_busy" });

      expect(await continueAskUserTurn({ requestId: "q1", sessionId: "s1" })).toBe("busy");
      expect(closeUserFormContinuation).not.toHaveBeenCalled();
      expect(markResumeConsumedWith).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(2_000);
      expect(dispatchSessionContinuation).toHaveBeenCalledTimes(2);
      expect(closeUserFormContinuation).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a turn that throws is still closed, with no lease left to release", async () => {
    getById.mockResolvedValue(row(SETTLED));
    dispatchSessionContinuation.mockRejectedValueOnce(new Error("provider down"));

    expect(await continueAskUserTurn({ requestId: "q1", sessionId: "s1" })).toBe("turn_failed");

    const close = closeUserFormContinuation.mock.calls[0]![0] as { leaseHandle: unknown };
    expect(close.leaseHandle).toBeNull();
    expect(markResumeConsumedWith).toHaveBeenCalledTimes(1);
  });
});

describe("never an approval", () => {
  it("the resume module does not reach the approval path", () => {
    const source = readFileSync(
      resolve(__dirname, "../../../../vex-agent/engine/core/ask-user-resume.ts"),
      "utf8",
    );
    const imports = source.split("\n").filter((line) => /^\s*(import|from)\b|from "/.test(line));
    for (const line of imports) {
      expect(line).not.toMatch(/approval/i);
    }
    const code = source
      .split("\n")
      .filter((line) => !/^\s*(\*|\/\*\*|\/\/)/.test(line))
      .join("\n");
    expect(code).not.toMatch(/approval_intents|paused_approval|approved\s*[:=]/);
  });
});
