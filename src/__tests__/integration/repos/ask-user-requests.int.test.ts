/**
 * Integration: the ask-user requests repo against real Postgres.
 *
 * The properties that matter are the compare-and-set writes: a question
 * settles once, its result is stamped once, and its resumed turn is marked
 * once. Those are about what concurrent transactions can see of each other,
 * which a mocked client cannot show.
 */

import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { closePool, execute, queryOne, withTransaction } from "@vex-agent/db/client.js";
import * as repo from "@vex-agent/db/repos/ask-user-requests.js";
import { makeSession, resetDb } from "../setup/fixtures.js";

const QUESTIONS = [
  {
    header: "Chain",
    question: "Which chain should I use?",
    options: [{ label: "Base" }, { label: "Solana" }],
  },
];

const DAY_MS = 24 * 60 * 60 * 1000;

async function create(
  sessionId: string,
  overrides: { toolCallId?: string; expiresAt?: Date } = {},
): Promise<repo.AskUserRequest> {
  return withTransaction((client) =>
    repo.createWith(client, {
      id: randomUUID(),
      sessionId,
      toolCallId: overrides.toolCallId ?? `call_${randomUUID()}`,
      questions: QUESTIONS,
      expiresAt: overrides.expiresAt ?? new Date(Date.now() + DAY_MS),
    }),
  );
}

async function settle(
  row: repo.AskUserRequest,
  settlement: repo.AskUserSettlement,
): Promise<repo.AskUserRequest | null> {
  return withTransaction((client) =>
    repo.settleIfPendingWith(client, row.id, row.sessionId, settlement),
  );
}

/** Push a pending row's deadline into the past without breaking its CHECK. */
async function makeOverdue(id: string): Promise<void> {
  await execute(
    `UPDATE ask_user_requests
        SET created_at = NOW() - INTERVAL '2 days', expires_at = NOW() - INTERVAL '1 second'
      WHERE id = $1`,
    [id],
  );
}

let sessionId: string;

beforeEach(async () => {
  await resetDb();
  sessionId = await makeSession();
});

afterAll(async () => {
  await resetDb();
  await closePool();
});

describe("create and read", () => {
  it("creates a pending question and reads it back as stored", async () => {
    const created = await create(sessionId, { toolCallId: "call_1" });

    expect(created).toMatchObject({
      sessionId,
      toolCallId: "call_1",
      status: "pending",
      questions: QUESTIONS,
      answers: null,
      resultMessageId: null,
      resumeConsumedAt: null,
    });
    expect(await repo.getById(created.id, sessionId)).toEqual(created);
    expect(await repo.getPendingForSession(sessionId)).toEqual(created);
  });

  it("scopes a read by id to its session", async () => {
    const created = await create(sessionId);
    const other = await makeSession();
    expect(await repo.getById(created.id, other)).toBeNull();
  });

  it("refuses a second pending question in the same session", async () => {
    await create(sessionId);
    await expect(create(sessionId)).rejects.toThrow(/ask_user_requests_one_pending_per_session/);
  });

  it("reads the pending question on the caller's transaction", async () => {
    const created = await create(sessionId);
    const seen = await withTransaction((client) =>
      repo.getPendingForSessionWith(client, sessionId),
    );
    expect(seen?.id).toBe(created.id);
  });

  it("lists a session's questions oldest first, and every pending one", async () => {
    const first = await create(sessionId);
    await settle(first, { status: "skipped" });
    const second = await create(sessionId);
    const elsewhere = await create(await makeSession());

    expect((await repo.listForSession(sessionId)).map((r) => r.id)).toEqual([first.id, second.id]);
    expect((await repo.listAllPending()).map((r) => r.id).sort())
      .toEqual([second.id, elsewhere.id].sort());
  });
});

describe("removing a question that was never shown", () => {
  it("deletes a pending row only, once", async () => {
    const row = await create(sessionId);
    const remove = (id: string) =>
      withTransaction((client) => repo.deletePendingWith(client, id, sessionId));

    expect(await remove(row.id)).toBe(true);
    expect(await repo.getById(row.id, sessionId)).toBeNull();
    expect(await remove(row.id)).toBe(false);

    const settled = await create(sessionId);
    await settle(settled, { status: "skipped" });
    expect(await remove(settled.id)).toBe(false);
    expect(await repo.getById(settled.id, sessionId)).not.toBeNull();
  });
});

describe("settle exactly once", () => {
  it("records answers only on an answered settlement", async () => {
    const row = await create(sessionId);
    const answers = [{ header: "Chain", selected: ["Base"] }];

    const settled = await settle(row, { status: "answered", answers });

    expect(settled).toMatchObject({ status: "answered", answers });
    expect(await repo.getPendingForSession(sessionId)).toBeNull();
  });

  it("settles a skip with no answers", async () => {
    const row = await create(sessionId);
    expect(await settle(row, { status: "skipped" })).toMatchObject({ status: "skipped", answers: null });
  });

  it("refuses a second settlement: the loser gets null and changes nothing", async () => {
    const row = await create(sessionId);
    await settle(row, { status: "answered", answers: [] });

    expect(await settle(row, { status: "expired" })).toBeNull();
    expect(await settle(row, { status: "answered", answers: ["other"] })).toBeNull();
    expect(await repo.getById(row.id, sessionId)).toMatchObject({ status: "answered", answers: [] });
  });

  it("lets exactly one of two racing settlements win", async () => {
    const row = await create(sessionId);
    const outcomes = await Promise.all([
      settle(row, { status: "answered", answers: [] }),
      settle(row, { status: "expired" }),
    ]);
    expect(outcomes.filter((o) => o !== null)).toHaveLength(1);
  });
});

describe("result stamp and resume marker", () => {
  it("stamps a result only on a settled row, and only once", async () => {
    const row = await create(sessionId);
    const stamp = (id: number) =>
      withTransaction((client) => repo.stampResultMessageWith(client, row.id, sessionId, id));

    expect(await stamp(10)).toBe(false); // still pending
    await settle(row, { status: "skipped" });
    expect(await stamp(10)).toBe(true);
    expect(await stamp(11)).toBe(false);
    expect((await repo.getById(row.id, sessionId))?.resultMessageId).toBe(10);
  });

  it("a refused stamp rolls the caller's transaction back", async () => {
    const row = await create(sessionId);
    await settle(row, { status: "skipped" });
    await withTransaction((client) => repo.stampResultMessageWith(client, row.id, sessionId, 10));

    await expect(
      withTransaction(async (client) => {
        await client.query("UPDATE sessions SET title = 'changed' WHERE id = $1", [sessionId]);
        if (!(await repo.stampResultMessageWith(client, row.id, sessionId, 11))) {
          throw new Error("already stamped");
        }
      }),
    ).rejects.toThrow("already stamped");
    const session = await queryOne<{ title: string | null }>(
      "SELECT title FROM sessions WHERE id = $1",
      [sessionId],
    );
    expect(session?.title).not.toBe("changed");
    expect((await repo.getById(row.id, sessionId))?.resultMessageId).toBe(10);
  });

  it("marks the resumed turn once, and never on a pending row", async () => {
    const row = await create(sessionId);
    const mark = () =>
      withTransaction((client) => repo.markResumeConsumedWith(client, row.id, sessionId));

    expect(await mark()).toBe(false);
    await settle(row, { status: "skipped" });
    expect(await mark()).toBe(true);
    expect(await mark()).toBe(false);
    expect((await repo.getById(row.id, sessionId))?.resumeConsumedAt).not.toBeNull();
  });
});

describe("sweeps", () => {
  it("lists only pending questions past their expiry", async () => {
    const overdue = await create(sessionId);
    await makeOverdue(overdue.id);
    await create(await makeSession()); // pending, not yet due
    const settledOverdue = await create(await makeSession());
    await makeOverdue(settledOverdue.id);
    await settle(settledOverdue, { status: "skipped" });

    expect((await repo.listOverdue()).map((r) => r.id)).toEqual([overdue.id]);
  });

  it("lists settled questions whose turn is still owed, with or without a result", async () => {
    const noResult = await create(sessionId);
    await settle(noResult, { status: "expired" });

    const withResult = await create(await makeSession());
    await settle(withResult, { status: "answered", answers: [] });
    await withTransaction((client) =>
      repo.stampResultMessageWith(client, withResult.id, withResult.sessionId, 5),
    );

    const done = await create(await makeSession());
    await settle(done, { status: "skipped" });
    await withTransaction((client) => repo.markResumeConsumedWith(client, done.id, done.sessionId));

    await create(await makeSession()); // still pending: nothing owed yet

    expect((await repo.listOutstandingResumes()).map((r) => r.id).sort())
      .toEqual([noResult.id, withResult.id].sort());
  });
});
