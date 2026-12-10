/**
 * The one place the Anthropic SDK client is built.
 *
 * Every option the SDK would otherwise read from the environment or default
 * to something unsafe is set here explicitly:
 *   - the key is passed in (from the vault slot, never `ANTHROPIC_API_KEY` or
 *     `ANTHROPIC_AUTH_TOKEN` read by the SDK on its own), and so is the base
 *     URL (never `ANTHROPIC_BASE_URL`);
 *   - `maxRetries: 0`: a paid call is sent at most once (the SDK retries
 *     twice by default, after a status or a dropped connection);
 *   - the SDK's own logger is off and silent, and its OpenTelemetry tracing is
 *     off, so a request or response body can never reach a log or a span
 *     (the SDK logs an unparsable stream chunk verbatim at `error`);
 *   - a redirect is refused, not followed.
 */

import Anthropic from "@anthropic-ai/sdk";

import { NATIVE_REQUEST_DEADLINE_MS, noRedirectFetch } from "../native/fetch.js";

export const ANTHROPIC_BASE_URL = "https://api.anthropic.com";
export const ANTHROPIC_PROVIDER_NAME = "Anthropic";

export interface AnthropicClientOptions {
  /** Injected for tests; defaults to the global `fetch`. */
  readonly fetch?: typeof fetch;
  /** Per-request deadline, ms. */
  readonly timeoutMs?: number;
}

const SILENT_LOGGER = {
  error: () => undefined,
  warn: () => undefined,
  info: () => undefined,
  debug: () => undefined,
};

export function createAnthropicClient(apiKey: string, options: AnthropicClientOptions = {}): Anthropic {
  return new Anthropic({
    apiKey,
    baseURL: ANTHROPIC_BASE_URL,
    maxRetries: 0,
    timeout: options.timeoutMs ?? NATIVE_REQUEST_DEADLINE_MS,
    logLevel: "off",
    logger: SILENT_LOGGER,
    openTelemetry: { traces: false, propagation: false },
    fetch: noRedirectFetch(options.fetch),
  });
}
