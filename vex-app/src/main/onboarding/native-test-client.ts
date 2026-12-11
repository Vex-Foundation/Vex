/**
 * Check a direct provider's key (Anthropic, Google Gemini) with ONE real,
 * cheap call, and map any failure of that call, or of the model list, to a
 * bounded code and copy that names the provider.
 *
 * The engine's adapters send the call (once, never retried, the key only in
 * its header) and throw a lean error: a status, a bounded error type or
 * reason, a class. The provider's own text is never read here, so it can
 * never reach a log, the renderer or a stored failure code.
 */

import type { NativeProviderType } from "@vex-agent/inference/config.js";
import { readProviderErrorSignal } from "@vex-agent/inference/provider-error.js";
import { extractCauseCode } from "@vex-lib/error-cause.js";
import { err, ok, type Result, type VexError } from "@shared/ipc/result.js";
import { log } from "../logger/index.js";

export const NATIVE_PROVIDER_DISPLAY_NAMES: Readonly<Record<NativeProviderType, string>> = {
  anthropic: "Anthropic",
  gemini: "Google Gemini",
};

/** Error types and reasons that mean the key itself was refused, whatever the status. */
const KEY_REFUSED_TYPES = new Set([
  "authentication_error",
  "permission_error",
  "api_key_invalid",
  "api_key_service_blocked",
  "api_key_http_referrer_blocked",
  "permission_denied",
  "unauthenticated",
]);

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

/** What a failed key check or model list means to the user. Never the provider's text. */
export function mapNativeFailure(
  cause: unknown,
  provider: NativeProviderType,
  operation: "check" | "list",
  correlationId: string,
): VexError {
  const name = NATIVE_PROVIDER_DISPLAY_NAMES[provider];
  const signal = readProviderErrorSignal(cause);
  const causeCode = extractCauseCode(cause);
  const errorName = cause instanceof Error ? cause.name : typeof cause;
  log.warn(
    `[native-test-client] ${operation} failed provider=${provider} status=${signal.status ?? "none"} ` +
      `type=${signal.errorType ?? "none"} class=${signal.errorClass ?? errorName}` +
      `${causeCode === null ? "" : ` causeCode=${causeCode}`} correlationId=${correlationId}`,
  );
  const status = signal.status;
  const type = signal.errorType;

  if (status === 401 || status === 403 || (type !== null && KEY_REFUSED_TYPES.has(type))) {
    return failure(
      "provider.invalid_api_key",
      `${name} rejected the API key. Check the key in your ${name} account and try again.`,
      false,
      correlationId,
      causeCode,
    );
  }
  if (status === 402 || type === "billing_error") {
    return failure(
      "provider.insufficient_credits",
      `Your ${name} account cannot pay for this request. Check its billing, then retry.`,
      false,
      correlationId,
      causeCode,
    );
  }
  if (status === 404 || type === "not_found_error" || type === "not_found") {
    return failure(
      "provider.model_unsupported",
      `${name} could not find that model for this key. Pick another model and try again.`,
      false,
      correlationId,
      causeCode,
    );
  }
  if (status === 400 || status === 413 || status === 422) {
    return failure(
      "provider.model_unsupported",
      `${name} refused the test request for this model. Check the model id, that it takes tool calls, and your account's billing.`,
      false,
      correlationId,
      causeCode,
    );
  }
  if (status === 429) {
    return failure(
      "provider.unavailable",
      `${name} is rate limiting this key, or its quota is used up. Wait a minute, then retry.`,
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
  if (signal.errorClass === "RequestTimeoutError" || errorName === "TimeoutError") {
    return failure("provider.unavailable", `${name} took too long to answer. Try again in a moment.`, true, correlationId, causeCode);
  }
  if (signal.errorClass === "ConnectionError" || signal.errorClass === "RequestAbortedError") {
    return failure(
      "provider.unavailable",
      `Couldn't reach ${name}. Check your connection, then retry.`,
      true,
      correlationId,
      causeCode,
    );
  }
  return failure(
    "provider.test_failed",
    operation === "check"
      ? `${name} did not confirm the key. Try again in a moment.`
      : `The ${name} model list could not be read. Try again in a moment.`,
    true,
    correlationId,
    causeCode,
  );
}

export interface NativeCheckDeps {
  /** Injected for tests; production sends the engine adapter's own check. */
  readonly check?: (
    provider: NativeProviderType,
    apiKey: string,
    model: string,
    signal: AbortSignal | undefined,
  ) => Promise<void>;
}

async function sendCheck(
  provider: NativeProviderType,
  apiKey: string,
  model: string,
  signal: AbortSignal | undefined,
): Promise<void> {
  if (provider === "anthropic") {
    const { checkAnthropicKey } = await import("@vex-agent/inference/anthropic/key-check.js");
    await checkAnthropicKey(apiKey, model, signal);
    return;
  }
  const { checkGeminiKey } = await import("@vex-agent/inference/gemini/key-check.js");
  await checkGeminiKey(apiKey, model, signal);
}

/** Verify (provider, key, model) with one small tool-carrying call. */
export async function verifyNativeConnection(
  input: { readonly provider: NativeProviderType; readonly apiKey: string; readonly model: string },
  options: { readonly correlationId: string; readonly signal?: AbortSignal },
  deps: NativeCheckDeps = {},
): Promise<Result<{ readonly latencyMs: number }, VexError>> {
  const started = Date.now();
  try {
    await (deps.check ?? sendCheck)(input.provider, input.apiKey, input.model, options.signal);
    return ok({ latencyMs: Date.now() - started });
  } catch (cause) {
    return err(mapNativeFailure(cause, input.provider, "check", options.correlationId));
  }
}
