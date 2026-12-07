/**
 * "Verify connection" for an OpenAI-compatible provider (setup and Settings).
 *
 * Sends ONE real Chat Completions request to the chosen endpoint before
 * anything is saved, carrying one harmless tool, so the check proves the
 * address, the key, the model AND that the endpoint accepts a request with
 * tools, which every agent turn needs. Whether the model actually calls the
 * tool is reported (`toolCallSeen`) but not required: local models are often
 * weak at tool calling, and the setup form says "tool support unknown"
 * instead of refusing them.
 *
 * Safety contracts:
 *   - Sent through the engine's own transport (`openai-compatible/transport`),
 *     so the address rule (https anywhere, http only on `localhost` or
 *     `127.0.0.1`), the Bearer-header-only key and the refusal to follow a
 *     redirect are the same as on every real turn. Never retried: a paid call
 *     is sent at most once.
 *   - A hard wall-clock deadline (15s, like the OpenRouter verify), enforced
 *     by the transport itself.
 *   - The returned `VexError.message` is FIXED copy that names the preset
 *     ("Groq rejected the key"). It never carries the vendor's message, the
 *     key, or the address. The log line carries only the status, the class
 *     and the correlation id.
 */

import { postChatCompletion } from "@vex-agent/inference/openai-compatible/transport.js";
import type { OpenAICompatiblePreset } from "@vex-agent/inference/openai-compatible/presets.js";
import { readProviderErrorSignal } from "@vex-agent/inference/provider-error.js";
import { extractCauseCode } from "@vex-lib/error-cause.js";
import { err, ok, type Result, type VexError } from "@shared/ipc/result.js";
import { log } from "../logger/index.js";

const VERIFY_TIMEOUT_MS = 15_000;
/**
 * Room for one short tool call. A reasoning model may spend all of it
 * thinking and answer with nothing: the request was still accepted, which is
 * what this check proves.
 */
const VERIFY_MAX_OUTPUT_TOKENS = 64;

/** The one tool the verify request carries. It does nothing and is never run. */
export const VERIFY_TOOL_NAME = "vex_connection_check";

export interface OpenAICompatibleVerifyInput {
  readonly preset: OpenAICompatiblePreset;
  /** The address to call: the preset's own, or the checked Custom address. */
  readonly baseUrl: string;
  /** A SECRET, or `null` for a keyless endpoint. */
  readonly apiKey: string | null;
  readonly model: string;
}

export interface OpenAICompatibleVerifyOptions {
  readonly correlationId: string;
  /** The IPC call's own signal (window closed, app quitting). */
  readonly signal?: AbortSignal;
  /** Override timeout for tests. */
  readonly timeoutMs?: number;
  /** Injected for tests; defaults to the global `fetch`. */
  readonly fetch?: typeof fetch;
}

export interface OpenAICompatibleVerifyResult {
  readonly latencyMs: number;
  /** The model answered with a call to the check tool. */
  readonly toolCallSeen: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The request body: one user line, one tool, the preset's spelling of the cap. */
export function verifyRequestBody(preset: OpenAICompatiblePreset, model: string): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model,
    messages: [{ role: "user", content: `Call the ${VERIFY_TOOL_NAME} tool.` }],
    tools: [
      {
        type: "function",
        function: {
          name: VERIFY_TOOL_NAME,
          description: "Confirms the connection. Takes no arguments and does nothing.",
          parameters: { type: "object", properties: {}, additionalProperties: false },
        },
      },
    ],
    tool_choice: "auto",
    [preset.maxTokensField]: VERIFY_MAX_OUTPUT_TOKENS,
  };
  for (const [key, value] of Object.entries(preset.extraBody)) {
    if (!(key in body)) body[key] = value;
  }
  return body;
}

function sawToolCall(raw: unknown): boolean {
  const choices = isRecord(raw) && Array.isArray(raw.choices) ? raw.choices : [];
  const choice: unknown = choices[0];
  const message = isRecord(choice) && isRecord(choice.message) ? choice.message : {};
  return Array.isArray(message.tool_calls) && message.tool_calls.length > 0;
}

function failure(
  code: VexError["code"],
  message: string,
  retryable: boolean,
  correlationId: string,
  causeCode: string | null,
): VexError {
  return {
    code,
    domain: "onboarding",
    message,
    retryable,
    userActionable: true,
    redacted: true,
    correlationId,
    ...(causeCode !== null && { details: { causeCode } }),
  };
}

/**
 * Map a transport failure to the `provider.*` codes, with copy that names the
 * preset. Reads only the bounded signal the transport attached; the error's
 * own message is never used, because a vendor may echo the request in it.
 */
export function mapVerifyFailure(
  cause: unknown,
  preset: OpenAICompatiblePreset,
  correlationId: string,
): VexError {
  const name = preset.displayName;
  const signal = readProviderErrorSignal(cause);
  const causeCode = extractCauseCode(cause);
  const errorName = cause instanceof Error ? cause.name : typeof cause;
  log.warn(
    `[openai-compatible-test-client] verify failed preset=${preset.id} ` +
      `status=${signal.status ?? "none"} class=${signal.errorClass ?? errorName}` +
      `${causeCode === null ? "" : ` causeCode=${causeCode}`} correlationId=${correlationId}`,
  );
  const status = signal.status;

  if (status === 401 || status === 403) {
    return failure(
      "provider.invalid_api_key",
      preset.keyRequirement === "required"
        ? `${name} rejected the API key. Check the key in your ${name} account and try again.`
        : `${name} refused the request without a valid key. Enter the key this endpoint expects and try again.`,
      false,
      correlationId,
      causeCode,
    );
  }
  if (status === 402) {
    return failure(
      "provider.insufficient_credits",
      `Your ${name} account has no credit left for this model. Add credit in your ${name} account, then retry.`,
      false,
      correlationId,
      causeCode,
    );
  }
  if (status === 404) {
    return failure(
      "provider.model_unsupported",
      `${name} could not find that model. Check the model id and try again.`,
      false,
      correlationId,
      causeCode,
    );
  }
  if (status === 400 || status === 422) {
    return failure(
      "provider.model_unsupported",
      `${name} refused the test request for this model. Check the model id, and that the model supports tool calls.`,
      false,
      correlationId,
      causeCode,
    );
  }
  if (status === 429) {
    return failure(
      "provider.unavailable",
      `${name} is rate limiting this key. Wait a minute, then retry.`,
      true,
      correlationId,
      causeCode,
    );
  }
  if (status !== null && status >= 500) {
    return failure(
      "provider.unavailable",
      `${name} is having a problem right now. Try again in a few minutes.`,
      true,
      correlationId,
      causeCode,
    );
  }
  if (signal.errorClass === "RequestTimeoutError") {
    return failure(
      "provider.unavailable",
      `${name} took too long to answer. Try again in a moment.`,
      true,
      correlationId,
      causeCode,
    );
  }
  if (signal.errorClass === "ConnectionError" || signal.errorClass === "RequestAbortedError") {
    return failure(
      "provider.unavailable",
      preset.local
        ? `Couldn't reach ${name} on this computer. Check that it is running, then retry.`
        : `Couldn't reach ${name}. Check your connection and the address, then retry.`,
      true,
      correlationId,
      causeCode,
    );
  }
  return failure(
    "provider.test_failed",
    `${name} did not confirm the connection. Try again, or check the endpoint.`,
    true,
    correlationId,
    causeCode,
  );
}

/** Verify (address, key, model) with one tool-carrying chat completion. */
export async function verifyOpenAICompatibleConnection(
  input: OpenAICompatibleVerifyInput,
  options: OpenAICompatibleVerifyOptions,
): Promise<Result<OpenAICompatibleVerifyResult, VexError>> {
  const timeoutMs = options.timeoutMs ?? VERIFY_TIMEOUT_MS;
  const endpoint = { baseUrl: input.baseUrl, apiKey: input.apiKey, providerName: input.preset.displayName };
  const started = Date.now();
  try {
    const raw = await postChatCompletion(
      endpoint,
      verifyRequestBody(input.preset, input.model),
      options.signal,
      { ...(options.fetch !== undefined && { fetch: options.fetch }), deadlineMs: timeoutMs },
    );
    return ok({ latencyMs: Date.now() - started, toolCallSeen: sawToolCall(raw) });
  } catch (cause) {
    return err(mapVerifyFailure(cause, input.preset, options.correlationId));
  }
}
