/**
 * Every Anthropic SDK failure as the lean, named error the engine reads
 * (`native/errors.ts`). The SDK error itself, its message (which can carry
 * the response body), its headers and the request never leave this file.
 *
 * WHEN A CALL MAY HAVE BEEN CHARGED. `messages.create({stream: true})`
 * resolves once the API answered 200 and the event stream opened, so:
 *   - an error status BEFORE the stream opened is the API's refusal of a call
 *     it did not run. It is never marked as possibly run, and a 500, 502 or
 *     504 there is also marked as charging nothing (`noChargeReason`), since
 *     the Messages API does not bill a request that returns an error status.
 *     401 and 403 (the key), 429 (rate) and 503 or 529 (overloaded) already
 *     charge nothing by their status;
 *   - anything AFTER the stream opened (an `error` event, a dropped
 *     connection, a stream that ends without `message_stop`) may have run
 *     and been billed, and is never resent;
 *   - a connection failure counts as not sent only when its errno says no
 *     connection was made.
 */

import Anthropic from "@anthropic-ai/sdk";

import { retryAfterSecondsFromHeaders } from "../openrouter/retry-after.js";
import { abortedError, connectionError, nativeError } from "../native/errors.js";
import { INFERENCE_TIMEOUT_ERROR_NAME } from "../inference-timeout.js";
import { ANTHROPIC_PROVIDER_NAME } from "./client.js";

/** What the Messages API says when a prompt is over the model's window. */
const CONTEXT_OVERFLOW = /prompt is too long|input length and `max_tokens` exceed context limit|exceeds? the (model's )?context window/i;

/** 5xx statuses the API answers without running (or billing) the call. */
const NO_CHARGE_SERVER_STATUSES: ReadonlySet<number> = new Set([500, 502, 504]);

export interface AnthropicFailureContext {
  readonly operation: string;
  readonly apiKey: string;
  readonly callerSignal: AbortSignal | undefined;
  readonly deadline: AbortSignal;
  /** Whether the event stream had opened when the failure happened. */
  readonly streamOpened: boolean;
}

function boundedType(value: unknown): string | null {
  return typeof value === "string" && /^[a-z_]{1,64}$/.test(value) ? value : null;
}

/** A failure while reading an open stream: output may already have run. */
function streamBroken(base: { providerName: string; operation: string; apiKey: string }): Error {
  return nativeError({
    ...base,
    message: "the stream broke off",
    errorClass: "ConnectionError",
    requestMayHaveRun: true,
  });
}

export function anthropicError(err: unknown, context: AnthropicFailureContext): Error {
  const base = { providerName: ANTHROPIC_PROVIDER_NAME, operation: context.operation, apiKey: context.apiKey };
  const stopped = abortedError({ ...base, callerSignal: context.callerSignal, deadline: context.deadline });
  if (stopped !== null) return stopped;

  if (err instanceof Anthropic.APIConnectionTimeoutError) {
    return nativeError({
      ...base,
      message: "the request timed out",
      name: INFERENCE_TIMEOUT_ERROR_NAME,
      errorClass: "RequestTimeoutError",
      requestMayHaveRun: true,
    });
  }
  if (err instanceof Anthropic.APIUserAbortError) {
    return nativeError({
      ...base,
      message: "the request was stopped",
      name: "AbortError",
      errorClass: "RequestAbortedError",
      requestMayHaveRun: true,
    });
  }
  if (err instanceof Anthropic.APIConnectionError) {
    if (context.streamOpened) return streamBroken(base);
    return connectionError(base, err.cause ?? err);
  }
  if (err instanceof Anthropic.APIError) {
    // The one fact read from the API's text: a prompt over the model's
    // window, turned into the engine's bounded label. The text is never kept.
    const errorType =
      err.status === 400 && CONTEXT_OVERFLOW.test(err.message) ? "context_length_exceeded" : boundedType(err.type);
    const status = typeof err.status === "number" ? err.status : undefined;
    if (status === undefined || context.streamOpened) {
      // An `error` event inside an open stream: output may already have run.
      return nativeError({
        ...base,
        message: `the stream reported ${errorType ?? "an error"}`,
        errorType,
        requestMayHaveRun: true,
      });
    }
    return nativeError({
      ...base,
      message: `the API answered ${status}${errorType !== null ? ` (${errorType})` : ""}`,
      status,
      errorType,
      retryAfterSeconds: retryAfterSecondsFromHeaders(err.headers),
      requestMayHaveRun: false,
      noChargeReason: NO_CHARGE_SERVER_STATUSES.has(status) ? "unavailable" : null,
    });
  }
  if (context.streamOpened) {
    // The body could not be read (a dropped connection, a chunk that is not
    // JSON) after the stream opened.
    return streamBroken(base);
  }
  return nativeError({
    ...base,
    message: "the request could not be sent",
    errorClass: "UnexpectedClientError",
    requestMayHaveRun: true,
  });
}

/** A stream that ended without `message_stop`: cut off, and possibly billed. */
export function anthropicStreamCut(context: Pick<AnthropicFailureContext, "operation" | "apiKey">): Error {
  return nativeError({
    providerName: ANTHROPIC_PROVIDER_NAME,
    operation: context.operation,
    apiKey: context.apiKey,
    message: "the stream ended before the message did",
    errorClass: "ConnectionError",
    requestMayHaveRun: true,
  });
}
