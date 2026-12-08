/**
 * Integration: migration 187 (the questions the agent asks the user) against
 * real Postgres. The suite's database is already migrated by globalSetup; this
 * file re-applies 187 to prove it is idempotent, then proves each constraint:
 * one row per tool call, one pending question per session, answers only on an
 * answered row, no result stamp on a pending row, and the cascade from the
 * session.
 */

import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { closePool, execute, query, queryOne } from "@vex-agent/db/client.js";
import { getVexAgentMigrationsDir } from "@utils/package-assets.js";
import { makeSession, resetDb } from "../setup/fixtures.js";

const MIGRATION_187 = path.join(getVexAgentMigrationsDir(), "187_ask_user_requests.sql");

const QUESTIONS = JSON.stringify([
  { header: "Chain", question: "Which chain?", options: [{ label: "Base" }, { label: "Solana" }] },
]);

interface RowInput {
  readonly sessionId: string;
  readonly toolCallId?: string;
  readonly status?: string;
  readonly answers?: string | null;
  readonly questions?: string;
  readonly resultMessageId?: number | null;
  readonly expiresInSeconds?: number;
}

async function insertRow(input: RowInput): Promise<string> {
  const id = randomUUID();
  await execute(
    `INSERT INTO ask_user_requests
       (id, session_id, tool_call_id, questions, status, answers, result_message_id, expires_at)
     VALUES ($1, $2, $3, $4::jsonb, $5, $6::jsonb, $7, NOW() + make_interval(secs => $8))`,
    [
      id,
      input.sessionId,
      input.toolCallId ?? `call_${id}`,
      input.questions ?? QUESTIONS,
      input.status ?? "pending",
      input.answers ?? null,
      input.resultMessageId ?? null,
      input.expiresInSeconds ?? 86_400,
    ],
  );
  return id;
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

describe("migration 187: ask_user_requests", () => {
  it("re-applies without error (idempotent DDL)", async () => {
    await execute(readFileSync(MIGRATION_187, "utf8"));
    await execute(readFileSync(MIGRATION_187, "utf8"));
    const indexes = await query<{ indexname: string }>(
      `SELECT indexname FROM pg_indexes
        WHERE tablename = 'ask_user_requests' ORDER BY indexname`,
    );
    expect(indexes.map((r) => r.indexname)).toEqual([
      "ask_user_requests_expiry_idx",
      "ask_user_requests_one_pending_per_session",
      "ask_user_requests_pkey",
      "ask_user_requests_resume_idx",
      "ask_user_requests_session_call_key",
    ]);
  });

  it("stores a pending question with no answers and no result", async () => {
    const id = await insertRow({ sessionId });
    const row = await queryOne<Record<string, unknown>>(
      "SELECT status, answers, result_message_id, resume_consumed_at FROM ask_user_requests WHERE id = $1",
      [id],
    );
    expect(row).toEqual({
      status: "pending",
      answers: null,
      result_message_id: null,
      resume_consumed_at: null,
    });
  });

  it("refuses a second row for the same tool call", async () => {
    await insertRow({ sessionId, toolCallId: "call_1", status: "skipped" });
    await expect(insertRow({ sessionId, toolCallId: "call_1" }))
      .rejects.toThrow(/ask_user_requests_session_call_key/);
  });

  it("holds at most one pending question per session", async () => {
    await insertRow({ sessionId });
    await expect(insertRow({ sessionId }))
      .rejects.toThrow(/ask_user_requests_one_pending_per_session/);
    // A settled question does not count, and another session is independent.
    await insertRow({ sessionId, status: "expired" });
    await insertRow({ sessionId: await makeSession() });
  });

  it("accepts every settled status and refuses an unknown one", async () => {
    await insertRow({ sessionId, status: "answered", answers: "[]" });
    for (const status of ["skipped", "expired", "dismissed_by_message"]) {
      await insertRow({ sessionId, status });
    }
    await expect(insertRow({ sessionId, status: "approved" })).rejects.toThrow(/check/i);
  });

  it("carries answers only on an answered row", async () => {
    await expect(insertRow({ sessionId, status: "answered" }))
      .rejects.toThrow(/ask_user_requests_answers_only_when_answered/);
    await expect(insertRow({ sessionId, status: "skipped", answers: "[]" }))
      .rejects.toThrow(/ask_user_requests_answers_only_when_answered/);
    await expect(insertRow({ sessionId, answers: "[]" }))
      .rejects.toThrow(/ask_user_requests_answers_only_when_answered/);
  });

  it("never stamps a result on a pending row", async () => {
    await expect(insertRow({ sessionId, resultMessageId: 7 }))
      .rejects.toThrow(/ask_user_requests_result_only_when_settled/);
    // No foreign key: a result id that has moved to the archive still stamps.
    await insertRow({ sessionId, status: "skipped", resultMessageId: 999_999 });
  });

  it("refuses an empty question list and more than four questions", async () => {
    await expect(insertRow({ sessionId, questions: "[]" }))
      .rejects.toThrow(/ask_user_requests_questions_shape/);
    const five = JSON.stringify(Array.from({ length: 5 }, () => JSON.parse(QUESTIONS)[0]));
    await expect(insertRow({ sessionId, questions: five }))
      .rejects.toThrow(/ask_user_requests_questions_shape/);
    await expect(insertRow({ sessionId, questions: "{}" }))
      .rejects.toThrow(/ask_user_requests_questions_shape/);
  });

  it("refuses an expiry that is not after creation", async () => {
    await expect(insertRow({ sessionId, expiresInSeconds: -1 }))
      .rejects.toThrow(/ask_user_requests_expiry_after_creation/);
  });

  it("deletes the session's questions with the session", async () => {
    await insertRow({ sessionId });
    await execute("DELETE FROM sessions WHERE id = $1", [sessionId]);
    const rows = await query("SELECT id FROM ask_user_requests WHERE session_id = $1", [sessionId]);
    expect(rows).toHaveLength(0);
  });
});
