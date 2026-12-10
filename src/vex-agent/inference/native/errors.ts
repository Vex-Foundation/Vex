/**
 * The lean, named error every direct-adapter failure becomes (Anthropic,
 * Google Gemini), in the same shape the OpenAI-compatible transport gives
 * (`openai-compatible/transport.ts`): a plain `Error` with a scrubbed, bounded
 * message and the provider-neutral signal (`provider-error.ts`) attached as
 * non-enumerable own-properties. The SDK error, its body, its headers and the
 * request are never attached, so nothing downstream can log them.
 *
 * A vendor may echo the key it rejected, so the key in hand is removed from
 * the message by value before the generic scrubber runs.
 */

import { extractCauseCode } from "../../../lib/error-cause.js";
import { INFERENCE_TIMEOUT_ERROR_NAME } from "../inference-timeout.js";
import {
  attachCauseCode,
  attachErrorClass,
  attachErrorType,
  attachRetryAfterSeconds,
  attachStatus,
  scrubMessage,
} from "../openrouter/errors.js";
import {
  attachNoChargeReason,
  attachProviderName,
  attachRequestMayHaveRun,
  boundedErrorType,
  type NoChargeReason,
} from "../provider-error.js";

/** Status-mapped error classes, from the neutral vocabulary in `provider-error.ts`. */
const STATUS_ERROR_CLASS: ReadonlyMap<number, string> = new Map([
  [400, "BadRequestResponseError"],
  [401, "UnauthorizedResponseError"],
  [402, "PaymentRequiredResponseError"],
  [403, "ForbiddenResponseError"],
  [404, "NotFoundResponseError"],
  [408, "RequestTimeoutResponseError"],
  [409, "ConflictResponseError"],
  [413, "PayloadTooLargeResponseError"],
  [422, "UnprocessableEntityResponseError"],
  [429, "TooManyRequestsResponseError"],
  [500, "InternalServerResponseError"],
  [502, "BadGatewayResponseError"],
  [503, "ServiceUnavailableResponseError"],
  [524, "EdgeNetworkTimeoutResponseError"],
  [529, "ProviderOverloadedResponseError"],
]);

export function statusErrorClass(status: number): string | null {
  return STATUS_ERROR_CLASS.get(status) ?? null;
}

/** Errno codes that mean no connection was ever made, so nothing was sent. */
export const NOT_SENT_CAUSE_CODES: ReadonlySet<string> = new Set([
  "ECONNREFUSED",
  "ENOTFOUND",
  "EAI_AGAIN",
  "EHOSTUNREACH",
  "ENETUNREACH",
]);

export interface NativeFailure {
  /** "Anthropic", "Google Gemini": the name errors and notices carry. */
  readonly providerName: string;
  /** "streaming message", "model list". */
  readonly operation: string;
  /** Text to scrub into the message; never a body or a header. */
  readonly message: string;
  /** The key the call used, removed from the message by value. A SECRET. */
  readonly apiKey: string | null;
  readonly status?: number;
  readonly errorClass?: string | null;
  readonly errorType?: string | null;
  readonly retryAfterSeconds?: number | null;
  readonly causeCode?: string | null;
  readonly name?: string;
  /**
   * False only when the request provably never reached the vendor's model:
   * refused before sending, no connection made, or an error status before the
   * stream opened. Every other failure may have run and is marked so nothing
   * resends it.
   */
  readonly requestMayHaveRun: boolean;
  /** Set only where the vendor provably billed nothing (see `provider-error.ts`). */
  readonly noChargeReason?: NoChargeReason | null;
}

export function nativeError(failure: NativeFailure): Error {
  const key = failure.apiKey;
  const keyless =
    key !== null && key.length > 0 ? failure.message.split(key).join("[REDACTED:key]") : failure.message;
  const parts = [
    failure.status !== undefined ? `status=${failure.status}` : null,
    scrubMessage(keyless) ?? "unknown error",
  ].filter((part): part is string => part !== null);
  const err = new Error(`${failure.providerName} ${failure.operation} failed: ${parts.join(" | ")}`);
  if (failure.name !== undefined) err.name = failure.name;
  attachStatus(err, failure.status);
  attachErrorClass(err, failure.errorClass ?? (failure.status !== undefined ? statusErrorClass(failure.status) : null));
  attachErrorType(err, boundedErrorType(failure.errorType ?? null));
  attachRetryAfterSeconds(err, failure.retryAfterSeconds ?? null);
  attachCauseCode(err, failure.causeCode ?? null);
  attachProviderName(err, failure.providerName);
  if (failure.requestMayHaveRun) attachRequestMayHaveRun(err);
  if (failure.noChargeReason !== undefined && failure.noChargeReason !== null) {
    attachNoChargeReason(err, failure.noChargeReason);
  }
  return err;
}

/** True when an abort reason means "a deadline passed", not "the user stopped". */
function isTimeoutReason(reason: unknown): boolean {
  return reason instanceof Error && reason.name === INFERENCE_TIMEOUT_ERROR_NAME;
}

interface AbortContext {
  readonly providerName: string;
  readonly operation: string;
  readonly apiKey: string | null;
  readonly callerSignal: AbortSignal | undefined;
  readonly deadline: AbortSignal;
}

/**
 * The error for a call that ended because a signal fired, or `null` when no
 * signal did. A user Stop is an `AbortError`; a Kairos bound (an abort whose
 * reason is named `TimeoutError`) and the request deadline are timeouts, the
 * same split the other transports keep.
 */
export function abortedError(context: AbortContext): Error | null {
  const base = { providerName: context.providerName, operation: context.operation, apiKey: context.apiKey };
  if (context.callerSignal?.aborted === true) {
    if (isTimeoutReason(context.callerSignal.reason)) {
      return nativeError({
        ...base,
        message: "the request was stopped by a stream bound",
        name: INFERENCE_TIMEOUT_ERROR_NAME,
        errorClass: "RequestTimeoutError",
        requestMayHaveRun: true,
      });
    }
    return nativeError({
      ...base,
      message: "the request was stopped",
      name: "AbortError",
      errorClass: "RequestAbortedError",
      requestMayHaveRun: true,
    });
  }
  if (context.deadline.aborted) {
    return nativeError({
      ...base,
      message: "the request deadline passed",
      name: INFERENCE_TIMEOUT_ERROR_NAME,
      errorClass: "RequestTimeoutError",
      requestMayHaveRun: true,
    });
  }
  return null;
}

/**
 * A failure with no HTTP status: the connection could not be made, or it
 * dropped. Only an errno that says no connection was ever made counts as
 * "not sent"; anything else may have reached the vendor.
 */
export function connectionError(
  context: Omit<AbortContext, "callerSignal" | "deadline">,
  err: unknown,
): Error {
  const causeCode = extractCauseCode(err);
  return nativeError({
    ...context,
    message: "the connection failed",
    errorClass: "ConnectionError",
    causeCode,
    requestMayHaveRun: causeCode === null || !NOT_SENT_CAUSE_CODES.has(causeCode),
  });
}
