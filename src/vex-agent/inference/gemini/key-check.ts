/**
 * Check a Gemini key with one real, cheap call: a one-line generation from
 * the chosen model with a no-op function, so the check also proves the model
 * takes tools. Sent once, never retried; it throws the lean error `errors.ts`
 * builds (status and bounded labels only, never the API's text).
 */

import { createGeminiClient, type GeminiClientOptions } from "./client.js";
import { streamGeminiContent } from "./provider.js";
import { collectResponse } from "../native/collect.js";

/** Output cap for the check: room for a short thought and "OK". */
const CHECK_MAX_OUTPUT_TOKENS = 256;
export const GEMINI_KEY_CHECK_TIMEOUT_MS = 15_000;

export async function checkGeminiKey(
  apiKey: string,
  model: string,
  signal?: AbortSignal,
  options: GeminiClientOptions = {},
): Promise<void> {
  const client = createGeminiClient(apiKey, { ...options, timeoutMs: GEMINI_KEY_CHECK_TIMEOUT_MS });
  const deadline = AbortSignal.timeout(GEMINI_KEY_CHECK_TIMEOUT_MS);
  await collectResponse(
    streamGeminiContent(
      client,
      apiKey,
      {
        model,
        contents: [{ role: "user", parts: [{ text: "Reply with OK." }] }],
        config: {
          maxOutputTokens: CHECK_MAX_OUTPUT_TOKENS,
          tools: [
            {
              functionDeclarations: [
                {
                  name: "vex_connection_check",
                  description: "Does nothing. Present only to check that this model accepts tools.",
                  parametersJsonSchema: { type: "object", properties: {} },
                },
              ],
            },
          ],
          automaticFunctionCalling: { disable: true },
          automaticContinuation: false,
        },
      },
      signal === undefined ? deadline : AbortSignal.any([signal, deadline]),
      "key check",
    ),
    "gemini",
  );
}
