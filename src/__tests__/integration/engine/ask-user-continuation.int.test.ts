/**
 * Integration: ask-user continuations against real Postgres.
 *
 * Everything below the model call is real: the `ask_user_requests` row, the
 * transcript append, the compare-and-set settle and stamp, the session lease,
 * the operator-stop gate and its retention rule, the expiry sweep. Only the two
 * runners the gated turn hands off to (agent and mission setup) are recorded
 * stand-ins, because this suite is about what concurrent transactions can see
 * of each other, not about a model.
 *
 * The properties:
 *   - exactly one tool result per call, under a double submit and under a
 *     submit racing the expiry sweep;
 *   - exactly one continuation turn, even when the durable floor races an
 *     in-process continuation;
 *   - no stranded lease on any exit;
 *   - a Stop pressed while the question waits, or between the result and the
 *     dispatch, is honoured: no model turn runs, and the Stop is consumed once;
 *   - a question asked during mission setup continues as a setup turn.
 */

import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const agentTurns: string[] = [];
const setupTurns: string[] = [];
let turnGate: Promise<void> | null = null;

vi.mock("@vex-agent/inference/registry.js", () => ({
  resolveProvider: async () => ({ id: "test", loadConfig: async () => ({ model: "m", contextLimit: 128_000 }) }),
}));
// The session's model, stood in: the continuation runs on the provider it is
// handed (no chosen key) with a fixed config. `loadSessionInference` is what
// the turn's entry points call since a chat can choose its key.
vi.mock("@vex-agent/engine/core/runner/session-model.js", () => ({
  loadSessionInference: async <P>(provider: P) => ({ provider, config: { model: "m", contextLimit: 128_000 } }),
  loadSessionInferenceConfig: async () => ({ model: "m", contextLimit: 128_000 }),
}));

const IDLE_RESULT = {
  text: "ok",
  toolCallsMade: 0,
  pendingApprovals: [],
  stopReason: null,
  missionStatus: null,
};

vi.mock("@vex-agent/engine/core/runner/agent.js", () => ({
  runAgentTurnUnderLease: async (
    sessionId: string,
    _provider: unknown,
    _config: unknown,
    _signal: unknown,
    claimTurn?: () => Promise<boolean>,
  ) => {
    if (claimTurn !== undefined && !(await claimTurn())) return { ...IDLE_RESULT, text: null };
    agentTurns.push(sessionId);
    if (turnGate !== null) await turnGate;
    return IDLE_RESULT;
  },
}));
vi.mock("@vex-agent/engine/core/runner/setup-turn.js", () => ({
  runMissionSetupTurnUnderLease: async (input: {
    sessionId: string;
    claimTurn?: () => Promise<boolean>;
  }) => {
    if (input.claimTurn !== undefined && !(await input.claimTurn())) return { ...IDLE_RESULT, text: null };
    setupTurns.push(input.sessionId);
    return IDLE_RESULT;
  },
}));

const { closePool, execute, query, withTransaction } = await import("@vex-agent/db/client.js");
const repo = await import("@vex-agent/db/repos/ask-user-requests.js");
const { createDraft } = await import("@vex-agent/db/repos/missions.js");
const {
  answerAskUser,
  continueAskUserTurn,
  dismissAskUserByMessage,
  skipAskUser,
} = await import("@vex-agent/engine/core/ask-user-resume.js");
const { expireOverdueAskUserQuestions } = await import("@vex-agent/sync/ask-user-expiry.js");
const { enqueueSessionStopRequest } = await import("@vex-agent/engine/runtime/lease-and-status.js");
const { makeSession, resetDb } = await import("../setup/fixtures.js");

const QUESTIONS = [
  {
    header: "Chain",
    question: "Which chain should I use?",
    options: [{ label: "Base" }, { label: "Solana" }],
  },
];
const ANSWER = [{ selected: ["Base"] }];
const DAY_MS = 24 * 60 * 60 * 1000;

async function ask(sessionId: string, toolCallId = `call_${randomUUID()}`) {
  return withTransaction((client) =>
    repo.createWith(client, {
      id: randomUUID(),
      sessionId,
      toolCallId,
      questions: QUESTIONS,
      expiresAt: new Date(Date.now() + DAY_MS),
    }),
  );
}

async function makeOverdue(id: string): Promise<void> {
  await execute(
    `UPDATE ask_user_requests
        SET created_at = NOW() - INTERVAL '2 days', expires_at = NOW() - INTERVAL '1 second'
      WHERE id = $1`,
    [id],
  );
}

async function toolResults(sessionId: string, toolCallId: string): Promise<{ content: string }[]> {
  return query<{ content: string }>(
    `SELECT content FROM messages WHERE session_id = $1 AND role = 'tool' AND tool_call_id = $2`,
    [sessionId, toolCallId],
  );
}

async function leases(sessionId: string): Promise<unknown[]> {
  return query(`SELECT owner_id FROM runner_leases WHERE session_id = $1`, [sessionId]);
}

async function openStops(sessionId: string): Promise<unknown[]> {
  return query(
    `SELECT id FROM runtime_control_requests
      WHERE session_id = $1 AND kind = 'stop_terminal'
        AND mission_run_id IS NULL AND status IN ('pending', 'observed')`,
    [sessionId],
  );
}

beforeEach(async () => {
  await resetDb();
  agentTurns.length = 0;
  setupTurns.length = 0;
  turnGate = null;
});

afterAll(async () => {
  await resetDb();
  await closePool();
});

describe("exactly one result per call", () => {
  it("a double submit writes one result; the loser hears already_settled", async () => {
    const sessionId = await makeSession();
    const row = await ask(sessionId);

    const outcomes = await Promise.all([
      answerAskUser({ requestId: row.id, sessionId, answers: ANSWER }),
      answerAskUser({ requestId: row.id, sessionId, answers: ANSWER }),
    ]);

    expect(outcomes.map((o) => o.outcome).sort()).toEqual(["already_settled", "settled"]);
    const results = await toolResults(sessionId, row.toolCallId);
    expect(results).toHaveLength(1);
    expect(results[0]!.content).toContain('"Base"');
    expect(results[0]!.content.endsWith("This is not approval of any action.")).toBe(true);
    const stored = await repo.getById(row.id, sessionId);
    expect(stored).toMatchObject({ status: "answered", answers: ANSWER });
    expect(stored!.resultMessageId).not.toBeNull();
  });

  it("an answer racing the expiry sweep: one settlement, one result, one turn", async () => {
    const sessionId = await makeSession();
    const row = await ask(sessionId);
    await makeOverdue(row.id);

    const [answered] = await Promise.all([
      answerAskUser({ requestId: row.id, sessionId, answers: ANSWER }),
      expireOverdueAskUserQuestions(),
    ]);
    if (answered.outcome === "settled") {
      await continueAskUserTurn({ requestId: row.id, sessionId });
    }
    // Let the sweep's recovery pass pick up whatever is still owed.
    await expireOverdueAskUserQuestions();

    expect(await toolResults(sessionId, row.toolCallId)).toHaveLength(1);
    const stored = await repo.getById(row.id, sessionId);
    expect(["answered", "expired"]).toContain(stored!.status);
    expect(stored!.resumeConsumedAt).not.toBeNull();
    expect(agentTurns).toHaveLength(1);
    expect(await leases(sessionId)).toEqual([]);
  });

  it("a skip after an answer writes nothing more", async () => {
    const sessionId = await makeSession();
    const row = await ask(sessionId);

    await answerAskUser({ requestId: row.id, sessionId, answers: ANSWER });
    expect(await skipAskUser({ requestId: row.id, sessionId })).toEqual({ outcome: "already_settled" });
    expect(await dismissAskUserByMessage(sessionId, "message")).toEqual({ outcome: "none_pending" });

    expect(await toolResults(sessionId, row.toolCallId)).toHaveLength(1);
  });

  it("answers that do not fit the stored questions write nothing", async () => {
    const sessionId = await makeSession();
    const row = await ask(sessionId);

    const result = await answerAskUser({
      requestId: row.id,
      sessionId,
      answers: [{ selected: ["Arbitrum"] }],
    });

    expect(result).toMatchObject({ outcome: "invalid_answers", reason: "unknown_label" });
    expect(await toolResults(sessionId, row.toolCallId)).toHaveLength(0);
    expect((await repo.getById(row.id, sessionId))!.status).toBe("pending");
  });

  it("a typed message settles, writes the result before the message, and owes no turn", async () => {
    const sessionId = await makeSession();
    const row = await ask(sessionId);

    expect(await dismissAskUserByMessage(sessionId, "message")).toMatchObject({ outcome: "dismissed" });

    const results = await toolResults(sessionId, row.toolCallId);
    expect(results).toHaveLength(1);
    expect(results[0]!.content).toContain("typed a message instead");
    const stored = await repo.getById(row.id, sessionId);
    expect(stored).toMatchObject({ status: "dismissed_by_message" });
    expect(stored!.resumeConsumedAt).not.toBeNull();
    // The sweep finds nothing owed.
    await expireOverdueAskUserQuestions();
    expect(agentTurns).toHaveLength(0);
  });
});

describe("exactly one turn, and no stranded lease", () => {
  it("the continuation runs one turn, marks it consumed and releases the lease", async () => {
    const sessionId = await makeSession();
    const row = await ask(sessionId);
    await answerAskUser({ requestId: row.id, sessionId, answers: ANSWER });

    expect(await continueAskUserTurn({ requestId: row.id, sessionId })).toBe("resumed");

    expect(agentTurns).toEqual([sessionId]);
    expect((await repo.getById(row.id, sessionId))!.resumeConsumedAt).not.toBeNull();
    expect(await leases(sessionId)).toEqual([]);
    // A second continuation and the sweep run nothing more.
    expect(await continueAskUserTurn({ requestId: row.id, sessionId })).toBe("already_consumed");
    await expireOverdueAskUserQuestions();
    expect(agentTurns).toHaveLength(1);
  });

  it("the durable floor racing an in-process continuation runs the turn once", async () => {
    const sessionId = await makeSession();
    const row = await ask(sessionId);
    await answerAskUser({ requestId: row.id, sessionId, answers: ANSWER });

    let release!: () => void;
    turnGate = new Promise<void>((resolve) => { release = resolve; });
    const inProcess = continueAskUserTurn({ requestId: row.id, sessionId });
    // Wait for the in-process turn to hold the lease.
    await vi.waitFor(() => expect(agentTurns).toHaveLength(1));
    const sweep = await expireOverdueAskUserQuestions();
    expect(sweep.busy).toBe(1);
    release();
    expect(await inProcess).toBe("resumed");

    // The floor tries again after the in-process turn closed: nothing owed.
    await expireOverdueAskUserQuestions();
    expect(agentTurns).toHaveLength(1);
    expect(await leases(sessionId)).toEqual([]);
  });
});

describe("Stop while parked", () => {
  it("a Stop pressed while the question waits is retained, and the answer's turn honours it", async () => {
    const sessionId = await makeSession();
    const row = await ask(sessionId);

    // Nothing else is running, yet a turn is owed: the Stop must stay open for
    // that turn's gate, or the answer would run a model turn on a stopped session.
    expect((await enqueueSessionStopRequest({ sessionId })).outcome).toBe("queued");
    expect(await openStops(sessionId)).toHaveLength(1);

    await answerAskUser({ requestId: row.id, sessionId, answers: ANSWER });
    expect(await continueAskUserTurn({ requestId: row.id, sessionId })).toBe("resumed");

    expect(agentTurns).toHaveLength(0);
    // The result is still there: the user's answer is a fact, not a turn.
    expect(await toolResults(sessionId, row.toolCallId)).toHaveLength(1);
    expect((await repo.getById(row.id, sessionId))!.resumeConsumedAt).not.toBeNull();
    // Consumed exactly once, and no lease left behind.
    expect(await openStops(sessionId)).toHaveLength(0);
    expect(await leases(sessionId)).toEqual([]);
  });

  it("a Stop between the result and the dispatch is honoured", async () => {
    const sessionId = await makeSession();
    const row = await ask(sessionId);
    await answerAskUser({ requestId: row.id, sessionId, answers: ANSWER });

    expect((await enqueueSessionStopRequest({ sessionId })).outcome).toBe("queued");
    expect(await continueAskUserTurn({ requestId: row.id, sessionId })).toBe("resumed");

    expect(agentTurns).toHaveLength(0);
    expect(await openStops(sessionId)).toHaveLength(0);
    expect(await leases(sessionId)).toEqual([]);
  });

  it("a Stop after the continuation completed is not retained", async () => {
    const sessionId = await makeSession();
    const row = await ask(sessionId);
    await answerAskUser({ requestId: row.id, sessionId, answers: ANSWER });
    await continueAskUserTurn({ requestId: row.id, sessionId });

    expect(await enqueueSessionStopRequest({ sessionId })).toEqual({ outcome: "applied" });
    expect(await openStops(sessionId)).toHaveLength(0);
  });
});

describe("mission setup", () => {
  it("a question asked during setup continues as a setup turn, not an agent turn", async () => {
    const sessionId = await makeSession();
    await createDraft(randomUUID(), sessionId);
    const row = await ask(sessionId);
    await answerAskUser({ requestId: row.id, sessionId, answers: ANSWER });

    expect(await continueAskUserTurn({ requestId: row.id, sessionId })).toBe("resumed");

    expect(setupTurns).toEqual([sessionId]);
    expect(agentTurns).toEqual([]);
    expect(await leases(sessionId)).toEqual([]);
  });
});
