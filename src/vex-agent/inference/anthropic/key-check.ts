/**
 * Check an Anthropic key with one real, cheap call: a one-line Messages
 * request to the chosen model with a no-op tool, so the check also proves the
 * model takes tools. Sent once, never retried; it throws the lean error
 * `errors.ts` builds (status and error type only, never the API's text).
 */

import { createAnthropicClient, type AnthropicClientOptions } from "./client.js";
import { streamAnthropicMessage } from "./provider.js";
import { collectResponse } from "../native/collect.js";

/** Output cap for the check: enough for "OK", nothing more. */
const CHECK_MAX_TOKENS = 64;
/** The check's own deadline. */
export const ANTHROPIC_KEY_CHECK_TIMEOUT_MS = 15_000;

export async function checkAnthropicKey(
  apiKey: string,
  model: string,
  signal?: AbortSignal,
  options: AnthropicClientOptions = {},
): Promise<void> {
  const client = createAnthropicClient(apiKey, { ...options, timeoutMs: ANTHROPIC_KEY_CHECK_TIMEOUT_MS });
  const deadline = AbortSignal.timeout(ANTHROPIC_KEY_CHECK_TIMEOUT_MS);
  await collectResponse(
    streamAnthropicMessage(
      client,
      apiKey,
      {
        model,
        max_tokens: CHECK_MAX_TOKENS,
        messages: [{ role: "user", content: "Reply with OK." }],
        tools: [
          {
            name: "vex_connection_check",
            description: "Does nothing. Present only to check that this model accepts tools.",
            input_schema: { type: "object", properties: {} },
          },
        ],
        stream: true,
      },
      signal === undefined ? deadline : AbortSignal.any([signal, deadline]),
      "key check",
    ),
    "anthropic",
  );
}
