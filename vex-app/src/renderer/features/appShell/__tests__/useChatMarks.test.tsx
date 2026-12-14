/**
 * The chats list's marks, wired (`useChatMarks.ts`): `ChatMarksSync` seeds
 * the working chats from `runtime.listWorking`, follows every session's lease
 * edge on `engine.onControlState`, leaves a reply unseen when a chat that is
 * not open stops working, and clears it when the chat is opened;
 * `useChatRowMarks` adds Needs you from the app-wide approvals (less the
 * Lighter desk's) and the waiting questions.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { JSX } from "react";
import type { ApprovalPendingGlobalDto } from "@shared/schemas/approvals.js";
import type { AskUserListResult } from "@shared/schemas/ask-user.js";
import { CONTROL_STATE_EVENT_TYPE, type ControlStateEvent } from "@shared/schemas/runtime.js";
import type { Result } from "@shared/ipc/result.js";
import { ChatMarksSync, useChatRowMarks } from "../useChatMarks.js";
import { useChatMarksStore } from "../../../stores/chatMarksStore.js";
import { useUiStore } from "../../../stores/uiStore.js";

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const C = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const D = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

let listeners: Array<(event: ControlStateEvent) => void> = [];
let working: string[] = [];
let approvals: ApprovalPendingGlobalDto[] = [];
let questions: AskUserListResult = { requests: [] };

function ok<T>(data: T): Promise<Result<T>> {
  return Promise.resolve({ ok: true, data });
}

function approval(sessionId: string, origin: ApprovalPendingGlobalDto["origin"]): ApprovalPendingGlobalDto {
  return {
    id: `ap-${sessionId}`,
    sessionId,
    toolCallId: "tc-1",
    toolName: "wallet:send",
    status: "pending",
    permissionAtEnqueue: "restricted",
    createdAt: "2026-12-14T10:00:00.000Z",
    resolvedAt: null,
    reasoningPreview: "confirm transfer",
    actionKind: "read",
    riskLevel: "info",
    preview: null,
    expiresAt: null,
    decision: null,
    decisionReason: null,
    executionStatus: null,
    origin,
    projectId: null,
    requestedByClient: null,
    projectName: null,
    sessionTitle: "A chat",
  };
}

function lease(sessionId: string, leaseActive: boolean): ControlStateEvent {
  return {
    type: CONTROL_STATE_EVENT_TYPE,
    sessionId,
    missionRunId: null,
    runStatus: null,
    stopReason: null,
    pendingControlKind: null,
    leaseActive,
    leaseExpiresAt: leaseActive ? "2026-12-14T10:05:00.000Z" : null,
    correlationId: null,
  };
}

function push(event: ControlStateEvent): void {
  act(() => {
    for (const listener of listeners) listener(event);
  });
}

function Probe(): JSX.Element {
  const markOf = useChatRowMarks();
  return (
    <ul>
      {[A, B, C, D].map((id) => (
        <li key={id} data-testid={id}>
          {markOf(id)}
        </li>
      ))}
    </ul>
  );
}

function renderSync(): void {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ChatMarksSync />
      <Probe />
    </QueryClientProvider>,
  );
}

const markOf = (id: string): string | null => screen.getByTestId(id).textContent;

beforeEach(() => {
  listeners = [];
  working = [];
  approvals = [];
  questions = { requests: [] };
  useChatMarksStore.getState().reset();
  useUiStore.setState({ activeSessionId: null });
  Object.defineProperty(window, "vex", {
    configurable: true,
    writable: true,
    value: {
      engine: {
        onControlState: (listener: (event: ControlStateEvent) => void) => {
          listeners.push(listener);
          return () => {
            listeners = listeners.filter((other) => other !== listener);
          };
        },
      },
      runtime: { listWorking: () => ok({ sessionIds: working }) },
      approvals: { listPendingAll: () => ok(approvals) },
      askUser: { listPending: () => ok(questions) },
    },
  });
});

afterEach(() => {
  Reflect.deleteProperty(window, "vex");
});

describe("ChatMarksSync and useChatRowMarks", () => {
  it("seeds the turns running before the list listened", async () => {
    working = [A];
    renderSync();
    await waitFor(() => expect(markOf(A)).toBe("working"));
    expect(markOf(B)).toBe("idle");
  });

  it("follows a background chat's lease: working, then a new reply, then seen when opened", async () => {
    useUiStore.setState({ activeSessionId: C });
    renderSync();
    await waitFor(() => expect(listeners.length).toBeGreaterThan(0));
    push(lease(B, true));
    expect(markOf(B)).toBe("working");
    push(lease(B, false));
    expect(markOf(B)).toBe("new-reply");
    act(() => useUiStore.setState({ activeSessionId: B }));
    expect(markOf(B)).toBe("idle");
  });

  it("shows the open chat working, and leaves no new reply when its turn ends there", async () => {
    useUiStore.setState({ activeSessionId: A });
    renderSync();
    await waitFor(() => expect(listeners.length).toBeGreaterThan(0));
    push(lease(A, true));
    expect(markOf(A)).toBe("working");
    push(lease(A, false));
    expect(markOf(A)).toBe("idle");
  });

  it("says Needs you for a waiting approval or question, over Working, never for the desk's", async () => {
    working = [A];
    approvals = [approval(A, "agent"), approval(B, "desk")];
    questions = {
      requests: [
        {
          id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
          sessionId: C,
          status: "pending",
          questions: [],
          answers: null,
          expiresAt: "2026-12-14T11:00:00.000Z",
          createdAt: "2026-12-14T10:00:00.000Z",
          updatedAt: "2026-12-14T10:00:00.000Z",
        },
      ],
    };
    renderSync();
    await waitFor(() => expect(markOf(A)).toBe("needs-you"));
    expect(markOf(B)).toBe("idle");
    await waitFor(() => expect(markOf(C)).toBe("needs-you"));
    expect(markOf(D)).toBe("idle");
  });
});
