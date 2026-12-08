/**
 * Ask-user queries: the session read and the pending read go through
 * `window.vex.askUser`; a pushed change re-reads both; answer and skip send
 * only what the user chose and re-read afterwards.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { JSX } from "react";
import type { AskUserEventDto, AskUserRequestDto } from "@shared/schemas/ask-user.js";
import {
  answerQuestion,
  pendingQuestionOf,
  skipQuestion,
  useAskUserLiveSync,
  usePendingQuestions,
  useSessionQuestions,
} from "../ask-user.js";

const SESSION = "00000000-0000-4000-8000-0000000000a1";
const REQUEST = "00000000-0000-4000-8000-0000000000a2";
const NOW = "2026-12-07T12:00:00.000Z";

function question(over: Partial<AskUserRequestDto> = {}): AskUserRequestDto {
  return {
    id: REQUEST,
    sessionId: SESSION,
    status: "pending",
    questions: [
      { header: "Chain", question: "Which chain?", multiSelect: false, options: [{ label: "Base" }, { label: "Solana" }] },
    ],
    answers: null,
    expiresAt: NOW,
    createdAt: NOW,
    updatedAt: NOW,
    ...over,
  };
}

let pushed: ((event: AskUserEventDto) => void) | null = null;
const askUser = {
  list: vi.fn(),
  listPending: vi.fn(),
  answer: vi.fn(async () => ({ ok: true, data: { outcome: "settled" } })),
  skip: vi.fn(async () => ({ ok: true, data: { outcome: "settled" } })),
  onChanged: vi.fn((cb: (event: AskUserEventDto) => void) => {
    pushed = cb;
    return () => {
      pushed = null;
    };
  }),
};

let seen: { session?: unknown; pending?: unknown } = {};

function Host(): JSX.Element {
  useAskUserLiveSync();
  seen = { session: useSessionQuestions(SESSION).data, pending: usePendingQuestions().data };
  return <div />;
}

function mount(client = new QueryClient()): QueryClient {
  render(
    <QueryClientProvider client={client}>
      <Host />
    </QueryClientProvider>,
  );
  return client;
}

beforeEach(() => {
  seen = {};
  vi.clearAllMocks();
  askUser.list.mockResolvedValue({ ok: true, data: { requests: [question()] } });
  askUser.listPending.mockResolvedValue({ ok: true, data: { requests: [question()] } });
  (window as unknown as { vex: Record<string, unknown> }).vex = {
    ...(window as unknown as { vex?: Record<string, unknown> }).vex,
    askUser,
  };
});

afterEach(() => {
  cleanup();
});

describe("ask-user queries", () => {
  it("reads one session's questions and the pending list", async () => {
    mount();

    await waitFor(() => expect(seen.session).toBeDefined());
    expect(askUser.list).toHaveBeenCalledWith({ sessionId: SESSION });
    await waitFor(() => expect(askUser.listPending).toHaveBeenCalledTimes(1));
    expect(pendingQuestionOf(seen.session as never)?.id).toBe(REQUEST);
  });

  it("a pushed change re-reads both", async () => {
    mount();
    await waitFor(() => expect(askUser.list).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(askUser.listPending).toHaveBeenCalledTimes(1));

    pushed?.({ type: "engine.ask_user", sessionId: SESSION, requestId: REQUEST, kind: "settled", occurredAt: NOW });

    await waitFor(() => expect(askUser.list).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(askUser.listPending).toHaveBeenCalledTimes(2));
  });

  it("pendingQuestionOf ignores settled rows and failed reads", () => {
    expect(pendingQuestionOf({ ok: true, data: { requests: [question({ status: "answered" })] } })).toBeNull();
    expect(pendingQuestionOf(undefined)).toBeNull();
  });
});

describe("answer and skip", () => {
  it("answer sends only the session, the question id and the chosen answers", async () => {
    const client = new QueryClient();
    const result = await answerQuestion(client, {
      sessionId: SESSION,
      requestId: REQUEST,
      answers: [{ selected: ["Base"] }],
    });

    expect(result).toEqual({ ok: true, data: { outcome: "settled" } });
    expect(askUser.answer).toHaveBeenCalledWith({
      sessionId: SESSION,
      requestId: REQUEST,
      answers: [{ selected: ["Base"] }],
    });
  });

  it("skip sends the question id and re-reads", async () => {
    const client = new QueryClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");

    await skipQuestion(client, { sessionId: SESSION, requestId: REQUEST });

    expect(askUser.skip).toHaveBeenCalledWith({ sessionId: SESSION, requestId: REQUEST });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["askUser", "pending"] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["askUser", "session", SESSION] });
  });
});
