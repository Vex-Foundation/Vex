import type { Result } from "../../../ipc/result.js";
import type {
  CloudSendChatInput,
  CloudSendChatResult,
  CloudSendContinueInput,
  CloudSendInput,
  CloudSendOpenResult,
  CloudSendOptionsResult,
  CloudSendResult,
  CloudSendSummarizeInput,
  CloudSendSummaryResult,
} from "../../../schemas/cloud-send.js";
import type { AbortableInvocation } from "../common.js";

/** Sending picked items to the connected VEX Cloud account. A refusal is a value with words to show. */
export interface CloudSendBridge {
  /** The eight kinds, each item with why it cannot go when it cannot. */
  readonly options: () => Promise<Result<CloudSendOptionsResult>>;
  /** The chat's stored summary, else (or with `renew`) one call to the user's own model. Call it from a press only. */
  readonly summarizeChat: (input: CloudSendSummarizeInput) => AbortableInvocation<CloudSendSummaryResult>;
  /** Sends all picks or none, then opens the review page in the browser. */
  readonly sendItems: (input: CloudSendInput) => Promise<Result<CloudSendResult>>;
  readonly openReview: () => Promise<Result<CloudSendOpenResult>>;
  /** One chat as it may be continued in Cloud, or why it cannot. */
  readonly chat: (input: CloudSendChatInput) => Promise<Result<CloudSendChatResult>>;
  /** Sends that one chat's name and summary, then opens it in the browser. */
  readonly continueChat: (input: CloudSendContinueInput) => Promise<Result<CloudSendResult>>;
  /** The page `continueChat` opened, once more. */
  readonly openContinued: (input: CloudSendChatInput) => Promise<Result<CloudSendOpenResult>>;
}
