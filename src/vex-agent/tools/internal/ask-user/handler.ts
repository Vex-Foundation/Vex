/**
 * AskUser: draft a question for the user and park the turn on it.
 *
 * The handler never waits. It makes the wait durable (an `ask_user_requests`
 * row) and returns `pendingUserForm { kind: "ask_user" }`; the turn loop then
 * records the call WITHOUT a result and stops, and the resume appends the one
 * result when the user answers, skips, types over it, or it expires.
 *
 * EVERY CALL, IN ORDER:
 *  1. refused inside a running mission: nobody is at the screen. The registry
 *     hides the tool there, but the dispatcher does not enforce visibility, so
 *     this refusal is the real guard;
 *  2. refused outside a live model turn, or without the host's tool call id:
 *     only a live turn can park, and the row must name the call its result
 *     answers;
 *  3. the questions are parsed to the limits (`schema.ts`); a model-filled
 *     `answers` field is dropped;
 *  4. under the session control lock: refused if a question is already
 *     pending in this session, otherwise the row is written with a 24-hour
 *     expiry.
 *
 * NOTHING HERE IS AN APPROVAL. The handler writes no approval row, never reads
 * or sets `approved`, and never raises a card. The tool is `mutating: false`.
 */

import { randomUUID } from "node:crypto";

import type { ToolResult } from "../../types.js";
import type { InternalToolContext } from "../types.js";
import { parseAskUserArgs } from "./schema.js";

/** How long a question waits for the user before it expires. */
export const ASK_USER_EXPIRY_MS = 24 * 60 * 60 * 1000;

export type AskUserRefusal = "not_here" | "invalid_questions" | "already_pending";

function refused(reason: AskUserRefusal, message: string): ToolResult {
  const body = { status: "refused", reason, message };
  return { success: false, actionKind: "local_write", output: JSON.stringify(body), data: body };
}

/** Postgres unique violation: the one-pending-per-session index refused the row. */
function isUniqueViolation(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { code?: unknown }).code === "23505";
}

export async function handleAskUser(
  args: Record<string, unknown>,
  context: InternalToolContext,
): Promise<ToolResult> {
  if (context.missionRunId !== null) {
    return refused("not_here", "AskUser is not available while a mission is running: nobody is waiting to answer. Decide within the mission's rules.");
  }
  const toolCallId = context.toolCallId;
  if (context.modelOriginated !== true || toolCallId === undefined || toolCallId === "") {
    return refused("not_here", "AskUser can only be used in a live chat turn.");
  }

  const parsed = parseAskUserArgs(args);
  if (!parsed.ok) return refused("invalid_questions", parsed.message);

  // Dynamic, as the other DB-backed handlers read: no static tool -> DB edge.
  const { withTransaction } = await import("@vex-agent/db/client.js");
  const { acquireSessionControlLock } = await import("@vex-agent/engine/runtime/lease-and-status.js");
  const repo = await import("@vex-agent/db/repos/ask-user-requests.js");

  let requestId: string | null;
  try {
    requestId = await withTransaction(async (client) => {
      // FIRST statement, per the global lock order.
      await acquireSessionControlLock(client, context.sessionId);
      if (await repo.getPendingForSessionWith(client, context.sessionId)) return null;
      const row = await repo.createWith(client, {
        id: randomUUID(),
        sessionId: context.sessionId,
        toolCallId,
        questions: parsed.questions,
        expiresAt: new Date(Date.now() + ASK_USER_EXPIRY_MS),
      });
      return row.id;
    });
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
    requestId = null;
  }

  if (requestId === null) {
    return refused("already_pending", "A question is already waiting for the user in this session. Wait for their answer before asking another.");
  }

  // The turn loop keys off `pendingUserForm`; this output is not recorded.
  return {
    success: true,
    actionKind: "local_write",
    output: "The question is shown to the user. This turn pauses until they answer.",
    pendingUserForm: { kind: "ask_user", requestId },
  };
}
