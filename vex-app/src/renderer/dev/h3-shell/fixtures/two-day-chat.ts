/**
 * THE TWO-DAY CHAT - a conversation begun yesterday and taken up again
 * today, so the transcript spans two local days: it draws a day line over
 * its first row and another where today begins (a one-day chat draws none).
 * Vex's answers carry a bulleted list, a quote and a numbered list, so a
 * capture shows where list markers and a quote's rule stand in her bubble.
 *
 * Every row is a `SessionMessageDto` as `messages.list` returns it. The
 * rates are invented and plausible, as every harness figure is; no tool ran,
 * so the chat is words only.
 */

import type { MessagePage, SessionMessageDto } from "@shared/schemas/messages.js";
import { ok, type BridgeAnswers } from "../bridge.js";
import { DAY, HOUR, isoAt, MINUTE } from "../clock.js";
import { fixture } from "../mark.js";
import { MODEL } from "./base.js";
import { FUNDING_CHAT } from "./sessions.js";

const SECOND = 1_000;

function message(
  id: number,
  agoMs: number,
  role: SessionMessageDto["role"],
  content: string,
): SessionMessageDto {
  return {
    id,
    sessionId: FUNDING_CHAT.id,
    role,
    kind: "text",
    content,
    createdAt: isoAt(-agoMs),
    toolCallId: null,
    toolName: null,
    toolCalls: null,
    explorerRefs: null,
    reasoning: null,
    durationMs: null,
    success: null,
    displayStatus: null,
    board: null,
    interruptDisposition: null,
  };
}

/** Yesterday at 11:30 and today at 14:10, at the harness's UTC clock. */
const YESTERDAY = DAY + 3 * HOUR;
const TODAY = 20 * MINUTE;

const ROWS: readonly SessionMessageDto[] = [
  message(401, YESTERDAY, "user", "What are Lighter's funding rates on BTC and ETH?"),
  message(
    402,
    YESTERDAY - 6 * SECOND,
    "assistant",
    [
      "Funding on Lighter, per hour, at the last read:",
      "",
      "- **BTC-PERP**: 0.0012%, longs pay shorts",
      "- **ETH-PERP**: 0.0031%, longs pay shorts",
      "",
      "> Funding changes every hour. A rate is a reading, not a forecast.",
      "",
      "Neither is large enough to change a trade on its own.",
    ].join("\n"),
  ),
  message(403, TODAY, "user", "Has ETH funding moved since yesterday?"),
  message(
    404,
    TODAY - 5 * SECOND,
    "assistant",
    [
      "Yes. ETH funding is 0.0019% an hour now, down from 0.0031%:",
      "",
      "1. Longs still pay shorts.",
      "2. The rate fell as open interest came down.",
      "",
      "Nothing here needs a decision.",
    ].join("\n"),
  ),
];

/** Every read the open chat makes, answered for the two-day chat at rest. */
export function twoDayChatAnswers(): BridgeAnswers {
  const page: MessagePage = fixture("two-day-chat.messages", {
    items: [...ROWS],
    nextCursor: null,
    hasMore: false,
  });
  return {
    messages: { list: () => ok(page) },
    runtime: {
      getState: () =>
        ok({
          sessionId: FUNDING_CHAT.id,
          hasActiveRun: false,
          missionRunId: null,
          status: null,
          stopReason: null,
          lastCheckpointAt: null,
          startedAt: null,
          iterationCount: null,
          leaseActive: false,
          leaseExpiresAt: null,
          pendingControlKind: null,
          stoppable: false,
          activity: { kind: "none" },
        }),
    },
    approvals: { listPending: () => ok([]), get: () => ok(null) },
    mission: { getDraft: () => ok(null) },
    usage: {
      getContextWindow: () =>
        ok({ sessionId: FUNDING_CHAT.id, tokensUsed: 4_200, contextLimit: MODEL.contextLength }),
      getLastTurn: () => ok(null),
    },
    sessions: {
      getModel: () =>
        ok({
          sessionId: FUNDING_CHAT.id,
          provider: MODEL.providerId,
          modelId: MODEL.modelId,
          source: "global_default",
          updatedAt: null,
          supportsReasoning: true,
          reasoning: MODEL.reasoning,
        }),
    },
    poolsLaunch: { getAwaiting: () => ok({ awaiting: null }) },
    lighterTrading: { getPendingAgentSetup: () => ok({ interaction: null }) },
  };
}
