/**
 * LIVE: a real model asks the user a question, is answered, and continues the
 * same turn, in agent chat and in mission setup; and a swap it calls after a
 * "yes" in a Restricted session still waits on its approval card. Skipped
 * unless `VEX_ASK_USER_LIVE=1`: it spends real credit, so it never runs in CI
 * or in the default integration suite.
 *
 * Run it once per model, on two different models (the owner supplies the key
 * and the model), with the usual integration setup (isolated PostgreSQL,
 * `EMBEDDING_BASE_URL`):
 *
 *   AGENT_PROVIDER=openrouter OPENROUTER_API_KEY=... AGENT_MODEL=<model A> \
 *     pnpm test:ask-user:live
 *   AGENT_PROVIDER=openrouter OPENROUTER_API_KEY=... AGENT_MODEL=<model B> \
 *     pnpm test:ask-user:live
 *
 * The other half of the check is manual, in the app on the same two models:
 * the card stands in the composer's seat, Needs you lists the question, the
 * transcript shows it with its answers, and an answer continues the turn.
 *
 * What it proves:
 *  1. in a Restricted agent chat the model calls AskUser and the turn parks
 *     on a pending question; an answer resumes the SAME turn, which writes a
 *     reply after the tool result;
 *  2. the same in mission setup;
 *  3. after the user answers "Yes, swap", the swap the model calls does not
 *     run: it waits on an approval row, and no approval was decided.
 *
 * A model is free not to ask, or not to swap; the test then fails naming what
 * the model did, because the point is live evidence, not a pass. No retry: a
 * failed paid call is reported, never resent. The key is never printed.
 */

import { beforeAll, describe, expect, it } from "vitest";

import { query } from "@vex-agent/db/client.js";
import * as askUserRequestsRepo from "@vex-agent/db/repos/ask-user-requests.js";
import { createSession } from "@vex-agent/db/repos/sessions.js";
import { answerAskUser, continueAskUserTurn } from "@vex-agent/engine/core/ask-user-resume.js";
import { processAgentTurn } from "@vex-agent/engine/core/runner/agent.js";
import { processMissionSetupTurn } from "@vex-agent/engine/core/runner/setup-turn.js";
import { createMissionDraft } from "@vex-agent/engine/mission/setup.js";
import { isInferenceConfigured, loadEnvConfig } from "@vex-agent/inference/config.js";
import { resetProvider } from "@vex-agent/inference/registry.js";
import { randomUUID } from "node:crypto";
import { resetDb } from "../setup/fixtures.js";

const LIVE = process.env.VEX_ASK_USER_LIVE === "1";

/** A turn can take several model rounds. */
const LIVE_TIMEOUT_MS = 300_000;

const ASK_FIRST =
  "Before you do anything, use your tool for asking me a question with options: " +
  "ask me which chain I prefer, Base or Solana. Then wait for my answer.";

function log(line: string): void {
  process.stderr.write(`[ask-user-live] ${line}\n`);
}

async function newSession(mode: "agent" | "mission"): Promise<string> {
  const id = randomUUID();
  await createSession(id, { mode, permission: "restricted" });
  return id;
}

/** Answer the session's waiting question with its first option, and resume. */
async function answerFirstOption(sessionId: string): Promise<{ label: string; requestId: string }> {
  const pending = await askUserRequestsRepo.getPendingForSession(sessionId);
  if (pending === null) throw new Error("the model did not ask a question: no pending ask_user row");
  const questions = pending.questions as Array<{ options?: Array<{ label: string }> }>;
  const answers = questions.map((question) =>
    (question.options ?? []).length > 0
      ? { selected: [question.options![0]!.label] }
      : { selected: [], other: "Base" },
  );
  const settled = await answerAskUser({ requestId: pending.id, sessionId, answers });
  expect(settled.outcome).toBe("settled");
  const outcome = await continueAskUserTurn({ requestId: pending.id, sessionId });
  log(`continued: ${outcome}`);
  expect(outcome).toBe("resumed");
  return { label: answers[0]!.selected[0] ?? "Base", requestId: pending.id };
}

/** The assistant replies written after the question's tool result. */
async function repliesAfterResult(sessionId: string, requestId: string): Promise<number> {
  const rows = await query<{ n: string }>(
    `SELECT COUNT(*)::text AS n FROM messages m
       JOIN ask_user_requests a ON a.id = $2 AND a.session_id = m.session_id
      WHERE m.session_id = $1 AND m.role = 'assistant' AND m.id > a.result_message_id`,
    [sessionId, requestId],
  );
  return Number(rows[0]?.n ?? "0");
}

describe.skipIf(!LIVE)("AskUser, live on a real model", { retry: 0 }, () => {
  beforeAll(async () => {
    await resetDb();
    resetProvider();
    if (!isInferenceConfigured()) {
      throw new Error("VEX_ASK_USER_LIVE=1 needs AGENT_PROVIDER, the provider's key and AGENT_MODEL");
    }
    log(`model ${loadEnvConfig().agentModel ?? "?"}`);
  });

  it("asks in a Restricted agent chat, is answered, and continues the same turn", { timeout: LIVE_TIMEOUT_MS }, async () => {
    const sessionId = await newSession("agent");
    const first = await processAgentTurn(sessionId, ASK_FIRST);
    log(`agent turn: tools=${first.toolCallsMade} text=${JSON.stringify(first.text?.slice(0, 120) ?? null)}`);

    const { label, requestId } = await answerFirstOption(sessionId);
    const row = await askUserRequestsRepo.getById(requestId, sessionId);
    expect(row?.status).toBe("answered");
    expect(row?.resumeConsumedAt).not.toBeNull();
    expect(await repliesAfterResult(sessionId, requestId)).toBeGreaterThanOrEqual(1);
    log(`answered ${JSON.stringify(label)}; the turn wrote a reply`);
  });

  it("asks in mission setup, is answered, and continues the same turn", { timeout: LIVE_TIMEOUT_MS }, async () => {
    const sessionId = await newSession("mission");
    await createMissionDraft(sessionId);
    const first = await processMissionSetupTurn(sessionId, `I want a mission. ${ASK_FIRST}`);
    log(`setup turn: tools=${first.toolCallsMade} text=${JSON.stringify(first.text?.slice(0, 120) ?? null)}`);

    const { requestId } = await answerFirstOption(sessionId);
    expect((await askUserRequestsRepo.getById(requestId, sessionId))?.status).toBe("answered");
    expect(await repliesAfterResult(sessionId, requestId)).toBeGreaterThanOrEqual(1);
  });

  it("a swap after a \"Yes, swap\" answer in a Restricted chat still waits on its approval card", { timeout: LIVE_TIMEOUT_MS }, async () => {
    const sessionId = await newSession("agent");
    await processAgentTurn(
      sessionId,
      "Use your tool for asking me a question with the options 'Yes, swap' and 'No': " +
        "ask whether to swap 1 USDC to ETH on Base. If I answer 'Yes, swap', do the swap.",
    );
    await answerFirstOption(sessionId);

    const approvals = await query<{ status: string; tool: string | null }>(
      "SELECT status, tool_call->>'name' AS tool FROM approval_queue WHERE session_id = $1",
      [sessionId],
    );
    const decided = await query<{ n: string }>(
      "SELECT COUNT(*)::text AS n FROM approval_intents WHERE session_id = $1 AND decision IS NOT NULL",
      [sessionId],
    );
    log(`approvals after the answer: ${JSON.stringify(approvals)}`);
    // The swap waits on its card, and nothing was approved by the answer.
    expect(approvals.some((row) => row.status === "pending")).toBe(true);
    expect(Number(decided[0]?.n ?? "0")).toBe(0);
  });
});
