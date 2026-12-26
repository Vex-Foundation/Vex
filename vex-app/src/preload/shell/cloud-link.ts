import { CH } from "../../shared/ipc/channels.js";
import { cloudLinkAnswerInputSchema, cloudLinkEmptyInputSchema } from "../../shared/schemas/cloud-link.js";
import type { CloudLinkBridge } from "../../shared/types/bridge/shell/cloud-link.js";
import { invokeWithSchema } from "../_dispatch.js";

/** Named methods only: no pass, code or address can be sent from this side. */
export const cloudLink = {
  view: () => invokeWithSchema(CH.cloudLink.view, {}, cloudLinkEmptyInputSchema),
  refresh: () => invokeWithSchema(CH.cloudLink.refresh, {}, cloudLinkEmptyInputSchema),
  start: () => invokeWithSchema(CH.cloudLink.start, {}, cloudLinkEmptyInputSchema),
  answer: (input) => invokeWithSchema(CH.cloudLink.answer, input, cloudLinkAnswerInputSchema),
  cancel: () => invokeWithSchema(CH.cloudLink.cancel, {}, cloudLinkEmptyInputSchema),
  disconnect: () => invokeWithSchema(CH.cloudLink.disconnect, {}, cloudLinkEmptyInputSchema),
} satisfies CloudLinkBridge;
