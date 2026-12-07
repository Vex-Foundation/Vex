/**
 * The AskUser handler: it drafts a question and parks the turn, and nothing
 * about it is an approval.
 *
 * Guarantees under test: refused inside a running mission (the dispatcher does
 * not enforce visibility, so the handler is the guard), outside a live model
 * turn, and without the host's call id; the questions are parsed to the limits
 * and a model-filled `answers` field is dropped; the row is written under the
 * session control lock with a 24-hour expiry, and a second pending question is
 * refused; the result parks through `pendingUserForm { kind: "ask_user" }`
 * and never asks for approval. The tool is defined but not yet offered.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  trace: [] as string[],
  pending: null as { id: string } | null,
  created: [] as Array<Record<string, unknown>>,
  createError: null as unknown,
  planPending: false,
}));

vi.mock("@vex-agent/db/client.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  withTransaction: async (fn: (client: unknown) => Promise<unknown>) => {
    db.trace.push("begin");
    const out = await fn({ query: vi.fn() });
    db.trace.push("commit");
    return out;
  },
}));
vi.mock("@vex-agent/engine/runtime/lease-and-status.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  acquireSessionControlLock: async (_client: unknown, sessionId: string) => {
    db.trace.push(`lock:${sessionId}`);
  },
}));
vi.mock("@vex-agent/db/repos/ask-user-requests.js", () => ({
  getPendingForSessionWith: async () => {
    db.trace.push("read_pending");
    return db.pending;
  },
  createWith: async (_client: unknown, input: Record<string, unknown>) => {
    db.trace.push("create");
    if (db.createError !== null) throw db.createError;
    db.created.push(input);
    return { id: input.id };
  },
}));
/** A stand-in internal handler, to see the context the internal route builds. */
const seenContexts = vi.hoisted(() => [] as Array<Record<string, unknown>>);
vi.mock("@vex-agent/tools/dispatcher/internal-loaders.js", async (importOriginal) => {
  const actual = await importOriginal<{ INTERNAL_TOOL_LOADERS: Record<string, unknown> }>();
  return {
    ...actual,
    INTERNAL_TOOL_LOADERS: {
      ...actual.INTERNAL_TOOL_LOADERS,
      PlanWrite: async () => async (_args: unknown, context: Record<string, unknown>) => {
        seenContexts.push(context);
        return { success: true, output: "ok" };
      },
    },
  };
});
vi.mock("@vex-agent/db/repos/session-plans.js", () => ({
  getActivePlan: async () => (db.planPending ? { enabled: true, accepted: false } : null),
}));

import { handleAskUser, ASK_USER_EXPIRY_MS } from "@vex-agent/tools/internal/ask-user/handler.js";
import { ASK_USER_TOOLS } from "@vex-agent/tools/registry/ask-user.js";
import { getToolDef } from "@vex-agent/tools/registry/lookup.js";
import { defaultVisibilityContext, getVisibleToolDefs } from "@vex-agent/tools/registry/visibility.js";
import { checkPlanAcceptanceDeny } from "@vex-agent/tools/dispatcher/plan-acceptance-gate.js";
import { dispatchTool } from "@vex-agent/tools/dispatcher.js";
import type { InternalToolContext } from "@vex-agent/tools/internal/types.js";
import { makeTestContext } from "../../_test-context.js";

const QUESTION = {
  header: "Chain",
  question: "Which chain should I use?",
  options: [{ label: "Base" }, { label: "Solana" }],
};

function liveContext(overrides: Partial<InternalToolContext> = {}): InternalToolContext {
  return makeTestContext({
    sessionId: "sess-1",
    modelOriginated: true,
    toolCallId: "call_1",
    ...overrides,
  });
}

function body(output: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(output);
  if (typeof parsed !== "object" || parsed === null) throw new Error("not an object");
  return { ...parsed };
}

beforeEach(() => {
  db.trace = [];
  db.pending = null;
  db.created = [];
  db.createError = null;
  db.planPending = false;
});

describe("where AskUser may run", () => {
  it("refuses inside a running mission, before touching the database", async () => {
    const result = await handleAskUser(
      { questions: [QUESTION] },
      liveContext({ sessionKind: "mission", missionRunId: "run-1", missionId: "m-1" }),
    );
    expect(result.success).toBe(false);
    expect(body(result.output)).toMatchObject({ status: "refused", reason: "not_here" });
    expect(result.pendingUserForm).toBeUndefined();
    expect(db.trace).toEqual([]);
  });

  it("refuses outside a live model turn, and without the host's call id", async () => {
    for (const context of [
      liveContext({ modelOriginated: undefined }),
      liveContext({ toolCallId: undefined }),
      liveContext({ toolCallId: "" }),
    ]) {
      const result = await handleAskUser({ questions: [QUESTION] }, context);
      expect(body(result.output)).toMatchObject({ reason: "not_here" });
      expect(result.pendingUserForm).toBeUndefined();
    }
    expect(db.trace).toEqual([]);
  });

  it("asks in mission setup", async () => {
    const result = await handleAskUser(
      { questions: [QUESTION] },
      liveContext({ sessionKind: "mission", missionId: "m-1", missionRunId: null }),
    );
    expect(result.pendingUserForm?.kind).toBe("ask_user");
  });
});

describe("drafting the question", () => {
  it("refuses questions outside the limits, writing nothing", async () => {
    const result = await handleAskUser(
      { questions: [{ ...QUESTION, options: [{ label: "Only one" }] }] },
      liveContext(),
    );
    expect(body(result.output)).toMatchObject({ status: "refused", reason: "invalid_questions" });
    expect(db.trace).toEqual([]);
  });

  it("writes the row under the session control lock and parks on it", async () => {
    const before = Date.now();
    const result = await handleAskUser({ questions: [QUESTION] }, liveContext());

    expect(db.trace).toEqual(["begin", "lock:sess-1", "read_pending", "create", "commit"]);
    expect(db.created).toHaveLength(1);
    const row = db.created[0]!;
    expect(row).toMatchObject({ sessionId: "sess-1", toolCallId: "call_1", questions: [QUESTION] });
    const expiresAt = (row.expiresAt as Date).getTime();
    expect(expiresAt).toBeGreaterThanOrEqual(before + ASK_USER_EXPIRY_MS);
    expect(expiresAt).toBeLessThanOrEqual(Date.now() + ASK_USER_EXPIRY_MS);

    expect(result.success).toBe(true);
    expect(result.pendingUserForm).toEqual({ kind: "ask_user", requestId: row.id });
  });

  it("drops an answers field the model filled in", async () => {
    await handleAskUser(
      { questions: [QUESTION], answers: [{ selected: ["Base"] }] },
      liveContext(),
    );
    expect(db.created[0]!.questions).toEqual([QUESTION]);
    expect(db.created[0]).not.toHaveProperty("answers");
  });

  it("refuses a second question while one is pending", async () => {
    db.pending = { id: "earlier" };
    const result = await handleAskUser({ questions: [QUESTION] }, liveContext());
    expect(body(result.output)).toMatchObject({ status: "refused", reason: "already_pending" });
    expect(result.pendingUserForm).toBeUndefined();
    expect(db.trace).not.toContain("create");
  });

  it("refuses when the one-pending index catches a race", async () => {
    db.createError = Object.assign(new Error("duplicate key"), { code: "23505" });
    const result = await handleAskUser({ questions: [QUESTION] }, liveContext());
    expect(body(result.output)).toMatchObject({ reason: "already_pending" });
  });

  it("lets any other database error through", async () => {
    db.createError = new Error("connection lost");
    await expect(handleAskUser({ questions: [QUESTION] }, liveContext())).rejects.toThrow("connection lost");
  });
});

describe("a question is never an approval", () => {
  it("never asks for approval and never reads the approved flag, in any access mode", async () => {
    for (const sessionPermission of ["restricted", "full"] as const) {
      db.created = [];
      const context = liveContext({ sessionPermission });
      const approvedRead = vi.fn(() => false);
      Object.defineProperty(context, "approved", { get: approvedRead });

      const result = await handleAskUser({ questions: [QUESTION] }, context);

      expect(result.pendingApproval).toBeUndefined();
      expect(result.pendingUserForm?.kind).toBe("ask_user");
      expect(approvedRead).not.toHaveBeenCalled();
    }
  });

  it("is defined as a non-mutating tool hidden while a mission runs", () => {
    const def = ASK_USER_TOOLS[0]!;
    expect(def).toMatchObject({
      name: "AskUser",
      kind: "internal",
      mutating: false,
      visibility: { hiddenInMissionRun: true },
    });
    expect(def.description).toContain("Never use it to ask permission for an action.");
  });

  it("is offered in agent chat and mission setup, never mutating, hidden while a mission runs", async () => {
    const def = getToolDef("AskUser");
    expect(def?.mutating).toBe(false);
    const visible = (ctx: Parameters<typeof defaultVisibilityContext>[0]) =>
      getVisibleToolDefs(defaultVisibilityContext(ctx)).some((tool) => tool.name === "AskUser");
    expect(visible({})).toBe(true);
    expect(visible({ permission: "full" })).toBe(true);
    expect(visible({ sessionKind: "mission", missionRunActive: false })).toBe(true);
    expect(visible({ sessionKind: "mission", missionRunActive: true })).toBe(false);

    // Dispatch reaches the real handler, which parks on a question: never an
    // approval card.
    const result = await dispatchTool(
      { name: "AskUser", toolCallId: "call_1", args: { questions: [QUESTION] } },
      liveContext(),
    );
    expect(result.pendingApproval).toBeUndefined();
    expect(result.pendingUserForm?.kind).toBe("ask_user");
  });

  it("the internal route hands the host's call id to the handler, not the arguments' one", async () => {
    seenContexts.length = 0;
    await dispatchTool(
      { name: "PlanWrite", toolCallId: "call_host", args: { plan_md: "x", toolCallId: "call_forged" } },
      liveContext({ toolCallId: undefined }),
    );
    expect(seenContexts).toHaveLength(1);
    expect(seenContexts[0]!.toolCallId).toBe("call_host");
  });

  it("passes the plan gate while a plan waits for acceptance", async () => {
    db.planPending = true;
    const context = liveContext({ planMode: true });
    expect(await checkPlanAcceptanceDeny(
      { name: "AskUser", toolCallId: "call_1", args: {} },
      context,
    )).toBeNull();
    // A side-effecting tool is still held.
    expect(await checkPlanAcceptanceDeny(
      { name: "Profile", toolCallId: "call_2", args: {} },
      context,
    )).not.toBeNull();
  });
});
