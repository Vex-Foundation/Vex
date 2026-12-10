/**
 * Every Google Gen AI SDK failure as the lean, named error the engine reads
 * (`native/errors.ts`). The SDK's `ApiError` message is the whole JSON error
 * body; only two bounded labels are read out of it (the canonical status,
 * such as `RESOURCE_EXHAUSTED`, and the `ErrorInfo` reason, such as
 * `API_KEY_INVALID`), and the message itself is never kept or logged.
 *
 * WHEN A CALL MAY HAVE BEEN CHARGED. `generateContentStream` resolves once
 * the API answered 200 and the stream opened, so:
 *   - an error status BEFORE the stream opened is the API's refusal of a call
 *     it did not run: never marked as possibly run. A key the API calls
 *     invalid (400 `API_KEY_INVALID`) is a refused key, like a 401 or 403;
 *     429 (quota) and 503 (overloaded) charge nothing by their status. A 500
 *     there is NOT marked as charging nothing: Google does not document it;
 *   - an error chunk inside the open stream, a dropped connection or a stream
 *     that ends without a finish reason may have run and is never resent;
 *   - a connection failure counts as not sent only when its errno says no
 *     connection was made.
 */

import { ApiError } from "@google/genai";

import { INFERENCE_TIMEOUT_ERROR_NAME } from "../inference-timeout.js";
import { abortedError, connectionError, nativeError } from "../native/errors.js";
import { GEMINI_PROVIDER_NAME } from "./client.js";

export interface GeminiFailureContext {
  readonly operation: string;
  readonly apiKey: string;
  readonly callerSignal: AbortSignal | undefined;
  readonly deadline: AbortSignal;
  readonly streamOpened: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const LABEL = /^[A-Z][A-Z0-9_]{1,63}$/;

/** What Gemini says when a prompt is over the model's input limit. */
const CONTEXT_OVERFLOW = /input token count .*exceeds|exceeds the maximum number of tokens/i;
/** The engine's own label for a context overflow (`classifyEngineFailure` reads it). */
export const CONTEXT_OVERFLOW_LABEL = "context_length_exceeded";

/** The `ErrorInfo` reason and the canonical status out of an `ApiError` message, nothing else. */
export function geminiErrorLabels(message: string): { readonly status: string | null; readonly reason: string | null } {
  const start = message.indexOf("{");
  if (start === -1) return { status: null, reason: null };
  let parsed: unknown;
  try {
    parsed = JSON.parse(message.slice(start));
  } catch {
    return { status: null, reason: null };
  }
  const error = isRecord(parsed) && isRecord(parsed.error) ? parsed.error : null;
  if (error === null) return { status: null, reason: null };
  const status = typeof error.status === "string" && LABEL.test(error.status) ? error.status : null;
  // The one fact read from the API's text: a prompt over the model's window,
  // turned into a bounded label. The text itself is never kept.
  if (status === "INVALID_ARGUMENT" && typeof error.message === "string" && CONTEXT_OVERFLOW.test(error.message)) {
    return { status, reason: CONTEXT_OVERFLOW_LABEL };
  }
  let reason: string | null = null;
  if (Array.isArray(error.details)) {
    for (const detail of error.details) {
      if (isRecord(detail) && typeof detail.reason === "string" && LABEL.test(detail.reason)) {
        reason = detail.reason;
        break;
      }
    }
  }
  return { status, reason };
}

export function geminiError(err: unknown, context: GeminiFailureContext): Error {
  const base = { providerName: GEMINI_PROVIDER_NAME, operation: context.operation, apiKey: context.apiKey };
  const stopped = abortedError({ ...base, callerSignal: context.callerSignal, deadline: context.deadline });
  if (stopped !== null) return stopped;

  if (err instanceof ApiError) {
    const labels = geminiErrorLabels(err.message);
    // Lower snake case, the shape every error type takes on its way to the
    // renderer (`API_KEY_INVALID` becomes `api_key_invalid`).
    const label = labels.reason ?? labels.status;
    const errorType = label === null ? null : label.toLowerCase();
    if (context.streamOpened) {
      return nativeError({
        ...base,
        message: `the stream reported ${errorType ?? "an error"}`,
        errorType,
        requestMayHaveRun: true,
      });
    }
    const status = Number.isInteger(err.status) ? err.status : undefined;
    return nativeError({
      ...base,
      message: `the API answered ${status ?? "an error"}${errorType !== null ? ` (${errorType})` : ""}`,
      ...(status !== undefined && { status }),
      errorType,
      requestMayHaveRun: false,
      noChargeReason: labels.reason === "API_KEY_INVALID" ? "key_refused" : null,
    });
  }
  if (context.streamOpened) {
    return nativeError({
      ...base,
      message: "the stream broke off",
      errorClass: "ConnectionError",
      requestMayHaveRun: true,
    });
  }
  if (err instanceof Error && err.name === "AbortError") {
    // The SDK's own per-attempt timer, which sits past the adapter's deadline.
    return nativeError({
      ...base,
      message: "the request timed out",
      name: INFERENCE_TIMEOUT_ERROR_NAME,
      errorClass: "RequestTimeoutError",
      requestMayHaveRun: true,
    });
  }
  return connectionError(base, err);
}

/** A stream that ended without a finish reason: cut off, and possibly billed. */
export function geminiStreamCut(context: Pick<GeminiFailureContext, "operation" | "apiKey">): Error {
  return nativeError({
    providerName: GEMINI_PROVIDER_NAME,
    operation: context.operation,
    apiKey: context.apiKey,
    message: "the stream ended before the answer did",
    errorClass: "ConnectionError",
    requestMayHaveRun: true,
  });
}
