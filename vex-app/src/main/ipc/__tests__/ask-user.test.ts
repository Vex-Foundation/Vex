/**
 * vex.askUser.* handlers: list and listPending map stored rows to DTOs through
 * the engine's own question schema; answer and skip settle through the
 * engine's ask-user resume (which checks the answers against the STORED row)
 * and wake the turn in the background; a refusal is a VALUE; a failure to
 * reach the database is `internal.unexpected` in the `askUser` domain.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

import { createTestWebContents, createTrustedSender, type TestIpcEvent } from "./test-sender.js";

type Handler = (event: TestIpcEvent, raw: unknown) => Promise<unknown>;
const handlers = vi.hoisted(() => new Map<string, Handler>());
const mocks = vi.hoisted(() => ({
  whenEngineDbReady: vi.fn(),
  listForSession: vi.fn(),
  listAllPending: vi.fn(),
  answerAskUser: vi.fn(),
  skipAskUser: vi.fn(),
  continueAskUserTurn: vi.fn(),
}));

vi.mock("electron", () => ({
  ipcMain: {
    handle: (channel: string, handler: Handler) => handlers.set(channel, handler),
    removeHandler: (channel: string) => handlers.delete(channel),
  },
  app: { isPackaged: true },
}));
vi.mock("../../logger/index.js", () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock("../../database/engine-db-readiness.js", () => ({
  whenEngineDbReady: (...args: unknown[]) => mocks.whenEngineDbReady(...args),
}));
vi.mock("@vex-agent/db/repos/ask-user-requests.js", () => ({
  listForSession: (...args: unknown[]) => mocks.listForSession(...args),
  listAllPending: (...args: unknown[]) => mocks.listAllPending(...args),
}));
vi.mock("@vex-agent/engine/core/ask-user-resume.js", () => ({
  answerAskUser: (...args: unknown[]) => mocks.answerAskUser(...args),
  skipAskUser: (...args: unknown[]) => mocks.skipAskUser(...args),
  continueAskUserTurn: (...args: unknown[]) => mocks.continueAskUserTurn(...args),
}));

const { registerAskUserHandlers } = await import("../ask-user.js");
const { CH } = await import("@shared/ipc/channels.js");
const gate = await import("../../lifecycle/execution-gate.js");

const sender = createTrustedSender({ sender: createTestWebContents() });
const REQUEST_ID = "00000000-0000-4000-8000-000000000a51";
const QUESTION_ID = "6f1c2a4e-8b3d-4c5e-9f10-1a2b3c4d5e6f";
const SESSION_ID = "session-1";
const NOW = "2026-12-07T12:00:00.000Z";

type CallResult = {
  readonly ok: boolean;
  readonly data?: unknown;
  readonly error?: { readonly code: string; readonly domain: string };
};

async function call(channel: string, payload: unknown): Promise<CallResult> {
  const handler = handlers.get(channel);
  if (handler === undefined) throw new Error(`Handler not registered: ${channel}`);
  return (await handler(sender, { requestId: REQUEST_ID, payload })) as CallResult;
}

function storedRow(over: Record<string, unknown> = {}) {
  return {
    id: QUESTION_ID,
    sessionId: SESSION_ID,
    toolCallId: "call_1",
    questions: [
      {
        header: "Chain",
        question: "Which chain should I use?",
        options: [{ label: "Base", description: "Cheaper gas" }, { label: "Solana" }],
      },
    ],
    status: "pending",
    answers: null,
    expiresAt: NOW,
    resultMessageId: null,
    resumeConsumedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...over,
  };
}

const ANSWER = { sessionId: SESSION_ID, requestId: QUESTION_ID, answers: [{ selected: ["Base"] }] };

beforeEach(() => {
  handlers.clear();
  vi.clearAllMocks();
  mocks.whenEngineDbReady.mockResolvedValue(undefined);
  mocks.listForSession.mockResolvedValue([]);
  mocks.listAllPending.mockResolvedValue([]);
  mocks.answerAskUser.mockResolvedValue({ outcome: "settled", request: storedRow({ status: "answered" }) });
  mocks.skipAskUser.mockResolvedValue({ outcome: "settled", request: storedRow({ status: "skipped" }) });
  mocks.continueAskUserTurn.mockResolvedValue("resumed");
  gate.openExecutionGate();
  registerAskUserHandlers();
});

describe("list", () => {
  it("maps one session's stored rows to DTOs", async () => {
    mocks.listForSession.mockResolvedValue([
      storedRow({ status: "answered", answers: [{ selected: ["Base"] }] }),
    ]);

    const result = await call(CH.askUser.list, { sessionId: SESSION_ID });

    expect(mocks.listForSession).toHaveBeenCalledWith(SESSION_ID);
    expect(result).toEqual({
      ok: true,
      data: {
        requests: [
          {
            id: QUESTION_ID,
            sessionId: SESSION_ID,
            status: "answered",
            questions: [
              {
                header: "Chain",
                question: "Which chain should I use?",
                multiSelect: false,
                options: [{ label: "Base", description: "Cheaper gas" }, { label: "Solana" }],
              },
            ],
            answers: [{ selected: ["Base"] }],
            expiresAt: NOW,
            createdAt: NOW,
            updatedAt: NOW,
          },
        ],
      },
    });
  });

  it("never carries answers for a row that was not answered", async () => {
    mocks.listForSession.mockResolvedValue([storedRow({ status: "skipped", answers: [{ selected: ["Base"] }] })]);

    const result = await call(CH.askUser.list, { sessionId: SESSION_ID });

    const data = result.data as { requests: { answers: unknown }[] };
    expect(data.requests[0]!.answers).toBeNull();
  });

  it("leaves out a stored row whose questions no longer parse", async () => {
    mocks.listAllPending.mockResolvedValue([storedRow({ questions: [{ header: "x" }] }), storedRow()]);

    const result = await call(CH.askUser.listPending, {});

    expect((result.data as { requests: unknown[] }).requests).toHaveLength(1);
  });

  it("a database that cannot be reached is internal.unexpected in the askUser domain", async () => {
    mocks.listAllPending.mockRejectedValue(new Error("db down"));

    const result = await call(CH.askUser.listPending, {});

    expect(result.ok).toBe(false);
    expect(result.error).toMatchObject({ code: "internal.unexpected", domain: "askUser" });
  });
});

describe("answer", () => {
  it("settles through the engine and wakes the turn in the background", async () => {
    const result = await call(CH.askUser.answer, ANSWER);

    expect(result).toEqual({ ok: true, data: { outcome: "settled" } });
    expect(mocks.answerAskUser).toHaveBeenCalledWith({
      requestId: QUESTION_ID,
      sessionId: SESSION_ID,
      answers: [{ selected: ["Base"] }],
    });
    expect(mocks.continueAskUserTurn).toHaveBeenCalledWith({ requestId: QUESTION_ID, sessionId: SESSION_ID });
  });

  it("returns a refusal as a value and wakes nothing", async () => {
    mocks.answerAskUser.mockResolvedValue({ outcome: "invalid_answers", reason: "unknown_label", questionIndex: 0 });

    const result = await call(CH.askUser.answer, ANSWER);

    expect(result).toEqual({
      ok: true,
      data: { outcome: "invalid_answers", reason: "unknown_label", questionIndex: 0 },
    });
    expect(mocks.continueAskUserTurn).not.toHaveBeenCalled();
  });

  it("a second answer hears already_settled and wakes nothing", async () => {
    mocks.answerAskUser.mockResolvedValue({ outcome: "already_settled" });

    expect(await call(CH.askUser.answer, ANSWER)).toEqual({ ok: true, data: { outcome: "already_settled" } });
    expect(mocks.continueAskUserTurn).not.toHaveBeenCalled();
  });

  it("refuses an answer that breaks the limits at the boundary, before the engine", async () => {
    const result = await call(CH.askUser.answer, {
      ...ANSWER,
      answers: [{ selected: ["Base"], other: "x".repeat(501) }],
    });

    expect(result.ok).toBe(false);
    expect(mocks.answerAskUser).not.toHaveBeenCalled();
  });

  it("does not let the renderer send anything but the answers", async () => {
    const result = await call(CH.askUser.answer, { ...ANSWER, questions: [], approved: true });

    expect(result.ok).toBe(false);
    expect(mocks.answerAskUser).not.toHaveBeenCalled();
  });

  it("a continuation that throws is logged, never surfaced to the click", async () => {
    mocks.continueAskUserTurn.mockRejectedValue(new Error("provider down"));

    expect(await call(CH.askUser.answer, ANSWER)).toEqual({ ok: true, data: { outcome: "settled" } });
  });
});

describe("skip", () => {
  it("settles as skipped and wakes the turn with that honest result", async () => {
    const result = await call(CH.askUser.skip, { sessionId: SESSION_ID, requestId: QUESTION_ID });

    expect(result).toEqual({ ok: true, data: { outcome: "settled" } });
    expect(mocks.skipAskUser).toHaveBeenCalledWith({ requestId: QUESTION_ID, sessionId: SESSION_ID });
    expect(mocks.continueAskUserTurn).toHaveBeenCalledTimes(1);
  });
});
