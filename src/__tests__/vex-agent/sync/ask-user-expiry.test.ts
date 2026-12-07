/**
 * The ask-user expiry sweep: expire first, then resume; a compare-and-set miss
 * is the user's answer winning, never a second result; and every settled row
 * whose turn never completed is continued.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const listOverdue = vi.fn();
const listOutstandingResumes = vi.fn();
const expireAskUser = vi.fn();
const continueAskUserTurn = vi.fn();
const order: string[] = [];

vi.mock("@vex-agent/db/repos/ask-user-requests.js", () => ({ listOverdue, listOutstandingResumes }));
vi.mock("@vex-agent/engine/core/ask-user-resume.js", () => ({ expireAskUser, continueAskUserTurn }));
vi.mock("@utils/logger.js", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

const { expireOverdueAskUserQuestions } = await import("@vex-agent/sync/ask-user-expiry.js");

const row = (id: string) => ({ id, sessionId: `s-${id}` });

beforeEach(() => {
  vi.clearAllMocks();
  order.length = 0;
  listOverdue.mockResolvedValue([]);
  listOutstandingResumes.mockResolvedValue([]);
  expireAskUser.mockImplementation(async (t: { requestId: string }) => {
    order.push(`expire:${t.requestId}`);
    return { outcome: "settled", request: row(t.requestId) };
  });
  continueAskUserTurn.mockImplementation(async (t: { requestId: string }) => {
    order.push(`continue:${t.requestId}`);
    return "resumed";
  });
});

describe("ask-user expiry", () => {
  it("expires an overdue question first and continues its turn after", async () => {
    listOverdue.mockResolvedValue([row("q1")]);

    const result = await expireOverdueAskUserQuestions();

    expect(order).toEqual(["expire:q1", "continue:q1"]);
    expect(expireAskUser).toHaveBeenCalledWith({ requestId: "q1", sessionId: "s-q1" });
    expect(result).toMatchObject({ expired: 1, resumed: 1, casMiss: 0 });
  });

  it("a question the user settled first is a cas miss: no result, no turn from the sweep", async () => {
    listOverdue.mockResolvedValue([row("q1")]);
    expireAskUser.mockResolvedValue({ outcome: "already_settled" });

    const result = await expireOverdueAskUserQuestions();

    expect(continueAskUserTurn).not.toHaveBeenCalled();
    expect(result).toMatchObject({ expired: 0, casMiss: 1 });
  });

  it("recovers turns that were settled but never consumed, once each", async () => {
    listOverdue.mockResolvedValue([row("q1")]);
    // q1 shows up as outstanding too (just expired); it is not continued twice.
    listOutstandingResumes.mockResolvedValue([row("q1"), row("q2")]);

    const result = await expireOverdueAskUserQuestions();

    expect(order).toEqual(["expire:q1", "continue:q1", "continue:q2"]);
    expect(result.resumed).toBe(2);
  });

  it("counts a busy session and a failed turn without stopping the sweep", async () => {
    listOutstandingResumes.mockResolvedValue([row("q1"), row("q2"), row("q3")]);
    continueAskUserTurn
      .mockResolvedValueOnce("busy")
      .mockRejectedValueOnce(new Error("db down"))
      .mockResolvedValueOnce("turn_failed");

    const result = await expireOverdueAskUserQuestions();

    expect(continueAskUserTurn).toHaveBeenCalledTimes(3);
    expect(result).toMatchObject({ busy: 1, failed: 2, resumed: 0 });
  });

  it("an expire that throws is counted and the next row still runs", async () => {
    listOverdue.mockResolvedValue([row("q1"), row("q2")]);
    expireAskUser.mockRejectedValueOnce(new Error("db down"));

    const result = await expireOverdueAskUserQuestions();

    expect(result).toMatchObject({ failed: 1, expired: 1 });
    expect(order).toEqual(["expire:q2", "continue:q2"]);
  });
});
