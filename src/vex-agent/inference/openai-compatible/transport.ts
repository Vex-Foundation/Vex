/**
 * The HTTP transport for an OpenAI-compatible Chat Completions endpoint.
 *
 * Plain `fetch`, no SDK: one POST to `{baseUrl}/chat/completions` (buffered or
 * streamed as SSE) and one GET of `{baseUrl}/models`. What it guarantees:
 *
 *   - **A paid call is sent at most once.** There is no retry here at all, not
 *     after a status, not after a dropped connection, not after a timeout: by
 *     the time any of those is visible the request body may already have
 *     reached the vendor and been billed. A caller that wants another attempt
 *     makes a new, deliberate call.
 *   - **The key goes only where the address says.** The address is checked
 *     again here (`base-url.ts`: https anywhere, http only on `localhost` or
 *     `127.0.0.1`), the key travels only as a `Bearer` header, never in a URL,
 *     and a redirect is refused rather than followed, so a 30x cannot move a
 *     keyed request to another host or down to plain http.
 *   - **Every request has a deadline.** The caller's signal (a user Stop, or a
 *     Kairos stream bound) is composed with a per-request deadline. A user
 *     Stop surfaces as an `AbortError`; a deadline, or a caller abort whose
 *     reason is named `TimeoutError`, surfaces as a timeout, the same split
 *     the OpenRouter path keeps.
 *   - **Errors are named and lean.** A failure becomes a plain `Error` whose
 *     message is scrubbed and bounded, with the provider-neutral signal
 *     (`provider-error.ts`) attached as non-enumerable own-properties: the
 *     status, a bounded error class, the vendor's error type, a retry hint
 *     and the provider's display name. The raw body, headers and the request
 *     are never attached.
 *   - **Reads are bounded.** An error body, a buffered response and one SSE
 *     event each have a size cap.
 */

import { extractCauseCode } from "../../../lib/error-cause.js";
import {
  attachCauseCode,
  attachErrorClass,
  attachErrorType,
  attachRetryAfterSeconds,
  attachStatus,
  scrubMessage,
} from "../openrouter/errors.js";
import { retryAfterSecondsFromHeaders } from "../openrouter/retry-after.js";
import { attachProviderName, attachRequestMayHaveRun, boundedErrorType } from "../provider-error.js";
import { INFERENCE_TIMEOUT_ERROR_NAME } from "../inference-timeout.js";
import { checkBaseUrl } from "./base-url.js";

/** Default per-request deadline: the same 5 minutes the streaming path allows. */
export const OPENAI_COMPATIBLE_REQUEST_DEADLINE_MS = 300_000;

/** Largest error body read; enough for any vendor's JSON error. */
const MAX_ERROR_BODY_BYTES = 64 * 1024;
/** Largest buffered response read (a long completion, or a big `/models`). */
const MAX_RESPONSE_BYTES = 16 * 1024 * 1024;
/** Largest single SSE event; a chunk is a few hundred bytes. */
const MAX_SSE_EVENT_BYTES = 1024 * 1024;

/** Where to send, with what key, and the name errors carry. */
export interface OpenAICompatibleEndpoint {
  /** Base URL; must pass the custom address rule. */
  readonly baseUrl: string;
  /** Model key, or `null` for a keyless endpoint. A SECRET. */
  readonly apiKey: string | null;
  /** Display name for errors ("Groq", "Ollama"). */
  readonly providerName: string;
}

export interface TransportOptions {
  /** Injected for tests; defaults to the global `fetch`. */
  readonly fetch?: typeof fetch;
  /** Per-request deadline, ms. Defaults to {@link OPENAI_COMPATIBLE_REQUEST_DEADLINE_MS}. */
  readonly deadlineMs?: number;
}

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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

interface FailureDetails {
  readonly status?: number;
  readonly errorClass?: string | null;
  readonly errorType?: string | null;
  readonly retryAfterSeconds?: number | null;
  readonly causeCode?: string | null;
  readonly name?: string;
  /**
   * False only when the request provably never left this machine (refused
   * before sending, or no connection was made). Every other failure may have
   * reached the vendor and is marked so nothing resends it.
   */
  readonly requestMayHaveRun?: boolean;
}

/** Errno codes that mean no connection was ever made, so nothing was sent. */
const NOT_SENT_CAUSE_CODES: ReadonlySet<string> = new Set([
  "ECONNREFUSED",
  "ENOTFOUND",
  "EAI_AGAIN",
  "EHOSTUNREACH",
  "ENETUNREACH",
]);

/** Build the lean, named error every transport failure becomes. */
function transportError(
  endpoint: OpenAICompatibleEndpoint,
  operation: string,
  message: string,
  details: FailureDetails = {},
): Error {
  // A vendor may echo the key it rejected; the generic redactor cannot know
  // every vendor's key shape, so the key in hand is removed by value first.
  const key = endpoint.apiKey;
  const keyless = key !== null && key.length > 0 ? message.split(key).join("[REDACTED:key]") : message;
  const parts = [
    details.status !== undefined ? `status=${details.status}` : null,
    scrubMessage(keyless) ?? "unknown error",
  ].filter((part): part is string => part !== null);
  const err = new Error(`${endpoint.providerName} ${operation} failed: ${parts.join(" | ")}`);
  if (details.name !== undefined) err.name = details.name;
  attachStatus(err, details.status);
  attachErrorClass(err, details.errorClass ?? null);
  attachErrorType(err, boundedErrorType(details.errorType ?? null));
  attachRetryAfterSeconds(err, details.retryAfterSeconds ?? null);
  attachCauseCode(err, details.causeCode ?? null);
  attachProviderName(err, endpoint.providerName);
  if (details.requestMayHaveRun !== false) attachRequestMayHaveRun(err);
  return err;
}

/** The vendor's `{ error: { message, type | code } }`, read defensively. */
function vendorError(body: unknown): { message: string | null; type: string | null } {
  const error = isRecord(body) ? body.error : undefined;
  if (typeof error === "string") return { message: error, type: null };
  if (!isRecord(error)) return { message: null, type: null };
  const message = typeof error.message === "string" ? error.message : null;
  const type =
    typeof error.type === "string" ? error.type : typeof error.code === "string" ? error.code : null;
  return { message, type };
}

/** Read at most `cap` bytes of a body as text; `null` when it is larger. */
async function readCappedText(body: ReadableStream<Uint8Array> | null, cap: number): Promise<string | null> {
  if (body === null) return "";
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > cap) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      text += decoder.decode(value, { stream: true });
    }
    return text + decoder.decode();
  } finally {
    reader.releaseLock();
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * The error a non-2xx response becomes. Reads a bounded slice of the body.
 *
 * The status is the signal: the vendor's own `type`/`code` is NOT attached as
 * the error type. Each vendor has its own vocabulary (OpenAI's 401 says
 * `invalid_request_error`, its 429 may say `requests`), and the shared
 * classifier ranks an error type above the status, so a vendor word it does
 * not know would turn a plain 401 or 429 into "unknown" and lose the remedy.
 */
async function statusError(
  endpoint: OpenAICompatibleEndpoint,
  operation: string,
  res: Response,
): Promise<Error> {
  const text = await readCappedText(res.body, MAX_ERROR_BODY_BYTES).catch(() => null);
  const vendor = vendorError(text === null ? undefined : parseJson(text));
  return transportError(endpoint, operation, vendor.message ?? res.statusText ?? "request failed", {
    status: res.status,
    errorClass: STATUS_ERROR_CLASS.get(res.status) ?? null,
    retryAfterSeconds: retryAfterSecondsFromHeaders(res.headers),
  });
}

/** True when an abort reason means "a deadline passed", not "the user stopped". */
function isTimeoutReason(reason: unknown): boolean {
  return reason instanceof Error && reason.name === INFERENCE_TIMEOUT_ERROR_NAME;
}

/**
 * The error a thrown fetch or read becomes. The caller's own abort decides
 * between a Stop and a timeout; the deadline is a timeout; anything else is a
 * connection failure with its errno code kept as `causeCode`.
 */
function thrownError(
  endpoint: OpenAICompatibleEndpoint,
  operation: string,
  err: unknown,
  callerSignal: AbortSignal | undefined,
  deadline: AbortSignal,
): Error {
  if (callerSignal?.aborted === true) {
    if (isTimeoutReason(callerSignal.reason)) {
      return transportError(endpoint, operation, "the request was stopped by a stream bound", {
        name: INFERENCE_TIMEOUT_ERROR_NAME,
        errorClass: "RequestTimeoutError",
      });
    }
    return transportError(endpoint, operation, "the request was stopped", {
      name: "AbortError",
      errorClass: "RequestAbortedError",
    });
  }
  if (deadline.aborted) {
    return transportError(endpoint, operation, "the request deadline passed", {
      name: INFERENCE_TIMEOUT_ERROR_NAME,
      errorClass: "RequestTimeoutError",
    });
  }
  const message = err instanceof Error ? err.message : String(err);
  const causeCode = extractCauseCode(err);
  return transportError(endpoint, operation, message, {
    errorClass: "ConnectionError",
    causeCode,
    requestMayHaveRun: causeCode === null || !NOT_SENT_CAUSE_CODES.has(causeCode),
  });
}

interface PreparedRequest {
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly signal: AbortSignal;
  readonly deadline: AbortSignal;
  readonly fetchImpl: typeof fetch;
}

function prepare(
  endpoint: OpenAICompatibleEndpoint,
  operation: string,
  path: "/chat/completions" | "/models",
  accept: string,
  callerSignal: AbortSignal | undefined,
  options: TransportOptions,
): PreparedRequest {
  const checked = checkBaseUrl(endpoint.baseUrl);
  if (!checked.ok) {
    throw transportError(endpoint, operation, `the endpoint address is not allowed (${checked.reason})`, {
      errorClass: "InvalidRequestError",
      requestMayHaveRun: false,
    });
  }
  const headers: Record<string, string> = { accept };
  if (endpoint.apiKey !== null && endpoint.apiKey.length > 0) {
    headers.authorization = `Bearer ${endpoint.apiKey}`;
  }
  const deadline = AbortSignal.timeout(options.deadlineMs ?? OPENAI_COMPATIBLE_REQUEST_DEADLINE_MS);
  const signal = callerSignal === undefined ? deadline : AbortSignal.any([callerSignal, deadline]);
  return { url: `${checked.url}${path}`, headers, signal, deadline, fetchImpl: options.fetch ?? fetch };
}

/** Send once. Never retried: see the module doc. */
async function sendOnce(
  endpoint: OpenAICompatibleEndpoint,
  operation: string,
  prepared: PreparedRequest,
  init: { readonly method: "GET" | "POST"; readonly body?: string },
  callerSignal: AbortSignal | undefined,
): Promise<Response> {
  let res: Response;
  try {
    res = await prepared.fetchImpl(prepared.url, {
      method: init.method,
      headers: init.body === undefined
        ? prepared.headers
        : { ...prepared.headers, "content-type": "application/json" },
      ...(init.body !== undefined && { body: init.body }),
      signal: prepared.signal,
      redirect: "error",
    });
  } catch (err) {
    throw thrownError(endpoint, operation, err, callerSignal, prepared.deadline);
  }
  if (!res.ok) throw await statusError(endpoint, operation, res);
  return res;
}

/** Read a bounded JSON body, mapping a read failure the same way as a send failure. */
async function readJson(
  endpoint: OpenAICompatibleEndpoint,
  operation: string,
  res: Response,
  prepared: PreparedRequest,
  callerSignal: AbortSignal | undefined,
): Promise<unknown> {
  let text: string | null;
  try {
    text = await readCappedText(res.body, MAX_RESPONSE_BYTES);
  } catch (err) {
    throw thrownError(endpoint, operation, err, callerSignal, prepared.deadline);
  }
  if (text === null) {
    throw transportError(endpoint, operation, "the response was larger than allowed", {
      errorClass: "ResponseValidationError",
    });
  }
  const parsed = parseJson(text);
  if (parsed === undefined) {
    throw transportError(endpoint, operation, "the response was not JSON", {
      errorClass: "ResponseValidationError",
    });
  }
  // Some servers answer 200 with an error object instead of a status.
  const vendor = vendorError(parsed);
  if (isRecord(parsed) && parsed.error !== undefined && parsed.error !== null) {
    throw transportError(endpoint, operation, vendor.message ?? "the endpoint returned an error", {
      errorType: vendor.type,
    });
  }
  return parsed;
}

/** POST a buffered (`stream: false`) chat completion and return its JSON body. */
export async function postChatCompletion(
  endpoint: OpenAICompatibleEndpoint,
  body: Readonly<Record<string, unknown>>,
  signal?: AbortSignal,
  options: TransportOptions = {},
): Promise<unknown> {
  const operation = "chat completion";
  const prepared = prepare(endpoint, operation, "/chat/completions", "application/json", signal, options);
  const res = await sendOnce(
    endpoint,
    operation,
    prepared,
    { method: "POST", body: JSON.stringify({ ...body, stream: false }) },
    signal,
  );
  return readJson(endpoint, operation, res, prepared, signal);
}

/** GET the endpoint's `/models` list as JSON. Free to call; still never retried. */
export async function getModels(
  endpoint: OpenAICompatibleEndpoint,
  signal?: AbortSignal,
  options: TransportOptions = {},
): Promise<unknown> {
  const operation = "model list";
  const prepared = prepare(endpoint, operation, "/models", "application/json", signal, options);
  const res = await sendOnce(endpoint, operation, prepared, { method: "GET" }, signal);
  return readJson(endpoint, operation, res, prepared, signal);
}

/**
 * The `data:` payload of one SSE event, or `null` for an event with none
 * (a comment heartbeat, a bare `event:` line).
 */
function eventData(rawEvent: string): string | null {
  const lines: string[] = [];
  for (const line of rawEvent.split(/\r?\n/)) {
    if (line.startsWith("data:")) lines.push(line.slice(line.startsWith("data: ") ? 6 : 5));
  }
  return lines.length === 0 ? null : lines.join("\n");
}

/**
 * POST a streamed (`stream: true`) chat completion and yield each parsed
 * chunk object in order, ending at `data: [DONE]` or the end of the body.
 * A mid-stream `{ error }` chunk is thrown as a named error. The response
 * body is cancelled whenever the consumer stops early or anything throws.
 */
export async function* streamChatCompletion(
  endpoint: OpenAICompatibleEndpoint,
  body: Readonly<Record<string, unknown>>,
  signal?: AbortSignal,
  options: TransportOptions = {},
): AsyncGenerator<Record<string, unknown>> {
  const operation = "streaming chat completion";
  const prepared = prepare(endpoint, operation, "/chat/completions", "text/event-stream", signal, options);
  const res = await sendOnce(
    endpoint,
    operation,
    prepared,
    { method: "POST", body: JSON.stringify({ ...body, stream: true }) },
    signal,
  );

  const contentType = res.headers.get("content-type") ?? "";
  if (!contentType.includes("text/event-stream")) {
    // A server that ignores `stream: true` (or answers 200 with an error)
    // sends one JSON body: read it, throw its error, or refuse it.
    await readJson(endpoint, operation, res, prepared, signal);
    throw transportError(endpoint, operation, "the endpoint did not stream", {
      errorClass: "ResponseValidationError",
    });
  }
  if (res.body === null) {
    throw transportError(endpoint, operation, "the stream had no body", {
      errorClass: "ResponseValidationError",
    });
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let finished = false;
  try {
    for (;;) {
      let read: ReadableStreamReadResult<Uint8Array>;
      try {
        read = await reader.read();
      } catch (err) {
        throw thrownError(endpoint, operation, err, signal, prepared.deadline);
      }
      if (read.done) {
        buffer += decoder.decode();
      } else {
        buffer += decoder.decode(read.value, { stream: true });
      }

      let boundary = /\r?\n\r?\n/.exec(buffer);
      while (boundary !== null) {
        const rawEvent = buffer.slice(0, boundary.index);
        buffer = buffer.slice(boundary.index + boundary[0].length);
        const data = eventData(rawEvent);
        if (data !== null) {
          if (data.trim() === "[DONE]") {
            finished = true;
            return;
          }
          const parsed = parseJson(data);
          if (!isRecord(parsed)) {
            throw transportError(endpoint, operation, "a stream event was not a JSON object", {
              errorClass: "ResponseValidationError",
            });
          }
          if (parsed.error !== undefined && parsed.error !== null) {
            const vendor = vendorError(parsed);
            throw transportError(endpoint, operation, vendor.message ?? "the stream reported an error", {
              errorType: vendor.type,
            });
          }
          yield parsed;
        }
        boundary = /\r?\n\r?\n/.exec(buffer);
      }

      if (buffer.length > MAX_SSE_EVENT_BYTES) {
        throw transportError(endpoint, operation, "a stream event was larger than allowed", {
          errorClass: "ResponseValidationError",
        });
      }
      if (read.done) {
        // A trailing event with no blank line after it still counts.
        const data = eventData(buffer);
        if (data !== null && data.trim() !== "[DONE]") {
          const parsed = parseJson(data);
          if (!isRecord(parsed)) {
            throw transportError(endpoint, operation, "a stream event was not a JSON object", {
              errorClass: "ResponseValidationError",
            });
          }
          yield parsed;
        }
        finished = true;
        return;
      }
    }
  } finally {
    if (!finished) await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
