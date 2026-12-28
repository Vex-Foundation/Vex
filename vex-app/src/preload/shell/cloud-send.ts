import { CH } from "../../shared/ipc/channels.js";
import {
  cloudSendChatInputSchema,
  cloudSendContinueInputSchema,
  cloudSendEmptyInputSchema,
  cloudSendInputSchema,
  cloudSendSummarizeInputSchema,
} from "../../shared/schemas/cloud-send.js";
import type { CloudSendBridge } from "../../shared/types/bridge/shell/cloud-send.js";
import { abortableInvoke, invokeWithSchema } from "../_dispatch.js";

/** Items cross by id, and only edited words with them. */
export const cloudSend = {
  options: () => invokeWithSchema(CH.cloudSend.options, {}, cloudSendEmptyInputSchema),
  summarizeChat: (input) => abortableInvoke(CH.cloudSend.summarizeChat, input, cloudSendSummarizeInputSchema),
  sendItems: (input) => invokeWithSchema(CH.cloudSend.send, input, cloudSendInputSchema),
  openReview: () => invokeWithSchema(CH.cloudSend.openReview, {}, cloudSendEmptyInputSchema),
  chat: (input) => invokeWithSchema(CH.cloudSend.chat, input, cloudSendChatInputSchema),
  continueChat: (input) => invokeWithSchema(CH.cloudSend.continueChat, input, cloudSendContinueInputSchema),
  openContinued: (input) => invokeWithSchema(CH.cloudSend.openContinued, input, cloudSendChatInputSchema),
} satisfies CloudSendBridge;
