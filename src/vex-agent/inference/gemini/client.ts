/**
 * The one place the Google Gen AI SDK client is built.
 *
 * Every option the SDK would otherwise read from the environment or default
 * to is set here explicitly:
 *   - the key is passed in (from the vault slot; the SDK never picks
 *     `GOOGLE_API_KEY` or `GEMINI_API_KEY` on its own), the Gemini Developer
 *     API is chosen (never Vertex AI or Enterprise from
 *     `GOOGLE_GENAI_USE_VERTEXAI`), and so are the base URL and the API
 *     version (never `GOOGLE_GEMINI_BASE_URL` or `GOOGLE_GENAI_API_VERSION`);
 *   - one attempt per call (`retryOptions.attempts: 1`): a paid call is sent
 *     at most once;
 *   - a redirect is refused, not followed.
 *
 * Per request, `params.ts` also turns off the SDK's automatic continuation
 * (which resends a request after a dropped stream) and automatic function
 * calling.
 */

import { GoogleGenAI } from "@google/genai";

import { NATIVE_REQUEST_DEADLINE_MS, noRedirectFetch } from "../native/fetch.js";

export const GEMINI_BASE_URL = "https://generativelanguage.googleapis.com";
export const GEMINI_API_VERSION = "v1beta";
export const GEMINI_PROVIDER_NAME = "Google Gemini";

/**
 * The SDK's own per-attempt timer is set a little past the adapter's deadline,
 * so the adapter's deadline fires first and the failure is named a timeout.
 */
const SDK_TIMEOUT_SLACK_MS = 5_000;

export interface GeminiClientOptions {
  /** Injected for tests; defaults to the global `fetch`. */
  readonly fetch?: typeof fetch;
  /** Per-request deadline, ms. */
  readonly timeoutMs?: number;
}

export function createGeminiClient(apiKey: string, options: GeminiClientOptions = {}): GoogleGenAI {
  return new GoogleGenAI({
    apiKey,
    vertexai: false,
    enterprise: false,
    apiVersion: GEMINI_API_VERSION,
    httpOptions: {
      baseUrl: GEMINI_BASE_URL,
      apiVersion: GEMINI_API_VERSION,
      timeout: (options.timeoutMs ?? NATIVE_REQUEST_DEADLINE_MS) + SDK_TIMEOUT_SLACK_MS,
      retryOptions: { attempts: 1 },
      fetch: noRedirectFetch(options.fetch),
    },
  });
}
