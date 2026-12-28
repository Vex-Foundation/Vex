/**
 * Send to VEX Cloud IPC (domain `cloudSend`).
 *
 * The renderer lists what may go, asks for a chat's summary, and sends its
 * picks by id. A refusal is a value with words to show. Nothing here signs or
 * starts agent work: continuing a mission stops it, and taking it back only
 * lets the mission's own channels start it again. So no channel sits behind
 * the execution gate.
 */

import { CH } from "@shared/ipc/channels.js";
import { err, ok, type Result } from "@shared/ipc/result.js";
import {
  cloudSendChatInputSchema,
  cloudSendChatResultSchema,
  cloudSendContinueInputSchema,
  cloudSendEmptyInputSchema,
  cloudSendInputSchema,
  cloudSendOpenResultSchema,
  cloudSendOptionsResultSchema,
  cloudSendResultSchema,
  cloudSendSummarizeInputSchema,
  cloudSendSummaryResultSchema,
} from "@shared/schemas/cloud-send.js";
import {
  cloudMissionContinueInputSchema,
  cloudMissionHandoverSchema,
  cloudMissionInputSchema,
  cloudMissionSentSchema,
  cloudMissionSessionInputSchema,
  cloudMissionTakeBackInputSchema,
  cloudMissionTakeBackResultSchema,
  cloudMissionViewSchema,
} from "@shared/schemas/cloud-mission.js";
import type { CloudMissions } from "../cloud-send/mission/missions.js";
import type { CloudSend } from "../cloud-send/send.js";
import type { Summarizer } from "../cloud-send/summarize.js";
import { log } from "../logger/index.js";
import { onSecretSessionLifecycle } from "../secrets/session.js";
import { cancelledError } from "./cancel-helpers.js";
import { type HandlerContext, registerHandler } from "./register-handler.js";

const DOMAIN = "cloudSend" as const;

async function answered<T>(step: () => Promise<T>, ctx: HandlerContext): Promise<Result<T>> {
  try {
    return ok(await step());
  } catch (cause) {
    if (ctx.signal.aborted) return err(cancelledError(DOMAIN, ctx.requestId));
    // The type only: a message could quote what was being sent.
    log.warn(`[ipc:vex:cloudSend] failed correlationId=${ctx.requestId} type=${cause instanceof Error ? cause.name : typeof cause}`);
    return err({
      code: "internal.unexpected",
      domain: DOMAIN,
      message: "That did not finish. Check that Vex is unlocked, then try again.",
      retryable: true,
      userActionable: true,
      redacted: true,
      correlationId: ctx.requestId,
    });
  }
}

export function registerCloudSendHandlers(parts: {
  readonly sender: CloudSend;
  readonly summarizer: Summarizer;
  readonly missions: CloudMissions;
}): ReadonlyArray<() => void> {
  const { sender, summarizer, missions } = parts;
  // The link ends its own use on a lock; a model call must end with it.
  const stopWatching = onSecretSessionLifecycle((state) => {
    if (state === "locked") summarizer.stop();
  });
  return [
    registerHandler({
      channel: CH.cloudSend.options,
      domain: DOMAIN,
      inputSchema: cloudSendEmptyInputSchema,
      outputSchema: cloudSendOptionsResultSchema,
      handle: (_input, ctx) => answered(() => sender.options(ctx.signal), ctx),
    }),
    registerHandler({
      channel: CH.cloudSend.summarizeChat,
      domain: DOMAIN,
      inputSchema: cloudSendSummarizeInputSchema,
      outputSchema: cloudSendSummaryResultSchema,
      handle: (input, ctx) => answered(() => summarizer.summarize(input.sessionId, input, ctx.signal), ctx),
    }),
    registerHandler({
      channel: CH.cloudSend.send,
      domain: DOMAIN,
      inputSchema: cloudSendInputSchema,
      outputSchema: cloudSendResultSchema,
      handle: (input, ctx) => answered(() => sender.send(input), ctx),
    }),
    registerHandler({
      channel: CH.cloudSend.openReview,
      domain: DOMAIN,
      inputSchema: cloudSendEmptyInputSchema,
      outputSchema: cloudSendOpenResultSchema,
      handle: (_input, ctx) => answered(() => sender.openReview(), ctx),
    }),
    registerHandler({
      channel: CH.cloudSend.chat,
      domain: DOMAIN,
      inputSchema: cloudSendChatInputSchema,
      outputSchema: cloudSendChatResultSchema,
      handle: (input, ctx) => answered(() => sender.chat(input.sessionId, ctx.signal), ctx),
    }),
    registerHandler({
      channel: CH.cloudSend.continueChat,
      domain: DOMAIN,
      inputSchema: cloudSendContinueInputSchema,
      outputSchema: cloudSendResultSchema,
      handle: (input, ctx) => answered(() => sender.continueChat(input), ctx),
    }),
    registerHandler({
      channel: CH.cloudSend.openContinued,
      domain: DOMAIN,
      inputSchema: cloudSendChatInputSchema,
      outputSchema: cloudSendOpenResultSchema,
      handle: (input, ctx) => answered(() => sender.openContinued(input.sessionId), ctx),
    }),
    registerHandler({
      channel: CH.cloudSend.mission,
      domain: DOMAIN,
      inputSchema: cloudMissionSessionInputSchema,
      outputSchema: cloudMissionViewSchema,
      handle: (input, ctx) => answered(() => missions.view(input.sessionId, ctx.signal), ctx),
    }),
    registerHandler({
      channel: CH.cloudSend.continueMission,
      domain: DOMAIN,
      inputSchema: cloudMissionContinueInputSchema,
      outputSchema: cloudMissionSentSchema,
      handle: (input, ctx) => answered(() => missions.continueMission(input), ctx),
    }),
    registerHandler({
      channel: CH.cloudSend.sendMissionAgain,
      domain: DOMAIN,
      inputSchema: cloudMissionInputSchema,
      outputSchema: cloudMissionSentSchema,
      handle: (input, ctx) => answered(() => missions.sendAgain(input), ctx),
    }),
    registerHandler({
      channel: CH.cloudSend.openMission,
      domain: DOMAIN,
      inputSchema: cloudMissionInputSchema,
      outputSchema: cloudSendOpenResultSchema,
      handle: (input, ctx) => answered(() => missions.open(input), ctx),
    }),
    registerHandler({
      channel: CH.cloudSend.missionHandover,
      domain: DOMAIN,
      inputSchema: cloudMissionInputSchema,
      outputSchema: cloudMissionHandoverSchema,
      handle: (input, ctx) => answered(() => missions.handover(input), ctx),
    }),
    registerHandler({
      channel: CH.cloudSend.takeBackMission,
      domain: DOMAIN,
      inputSchema: cloudMissionTakeBackInputSchema,
      outputSchema: cloudMissionTakeBackResultSchema,
      handle: (input, ctx) => answered(() => missions.takeBack(input), ctx),
    }),
    () => {
      stopWatching();
      summarizer.stop();
    },
  ];
}
