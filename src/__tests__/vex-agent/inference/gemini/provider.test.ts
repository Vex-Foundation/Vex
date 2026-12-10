/**
 * The direct Gemini adapter against a recorded fake `fetch` (no network,
 * fake keys). Pins the request (system instruction, tool pairing with ids and
 * thought signatures, thinking configuration, no sampling fields, no
 * automatic continuation), the stream (text, thoughts, tool calls, usage
 * with cached and thought tokens, finish reasons, a clean safety stop), the
 * replay payload's privacy, and the never-resend error rules.
 */

import { inspect } from "node:util";

import { afterEach, describe, expect, it, vi } from "vitest";

import type { EnvConfig } from "@vex-agent/inference/config.js";
import { geminiReasoningOf, thinkingConfigOf } from "@vex-agent/inference/gemini/capabilities.js";
import { GeminiProvider } from "@vex-agent/inference/gemini/provider.js";
import { SKIP_THOUGHT_SIGNATURE } from "@vex-agent/inference/gemini/replay.js";
import { GEMINI_REFUSAL_NOTE } from "@vex-agent/inference/gemini/stream.js";
import { noChargeFailure } from "@vex-agent/inference/key-failover.js";
import { readProviderErrorSignal, requestMayHaveRun } from "@vex-agent/inference/provider-error.js";
import type { InferenceConfig, ProviderMessage, ToolDefinition } from "@vex-agent/inference/types.js";
import {
  brokenSseResponse,
  drain,
  fakeFetch,
  jsonResponse,
  sseResponse,
  type RecordedRequest,
} from "../native/fake-fetch.js";

// A fake key, built at run time so no key-shaped literal sits in source.
const KEY = `AIza${"F".repeat(35)}`;
const MODEL = "gemini-3-flash-preview";

function env(overrides: Partial<EnvConfig> = {}): EnvConfig {
  return {
    agentProvider: "gemini",
    contextLimit: 200_000,
    openrouterApiKey: null,
    vexCloudSessionToken: null,
    agentModel: MODEL,
    openrouterEndpointTag: null,
    temperature: 0.7,
    maxOutputTokens: 8_192,
    streamBounds: { firstChunkTimeoutMs: 0, streamIdleTimeoutMs: 0, reasoningOnlyTimeoutMs: 0, inferenceRoundDeadlineMs: 0 },
    providerPreset: null,
    baseUrl: null,
    openAICompatibleApiKey: null,
    modelContextWindow: 1_048_576,
    nativeApiKey: KEY,
    ...overrides,
  };
}

const USAGE = {
  promptTokenCount: 1_200,
  cachedContentTokenCount: 1_000,
  candidatesTokenCount: 30,
  thoughtsTokenCount: 20,
  totalTokenCount: 1_250,
};

const TEXT_STREAM = [
  { data: { responseId: "resp-1", candidates: [{ content: { role: "model", parts: [{ text: "Thinking it over.", thought: true }] } }] } },
  { data: { candidates: [{ content: { role: "model", parts: [{ text: "Hello" }] } }] } },
  {
    data: {
      candidates: [{ content: { role: "model", parts: [{ text: " there" }] }, finishReason: "STOP" }],
      usageMetadata: USAGE,
    },
  },
];

const TOOL_STREAM = [
  {
    data: {
      responseId: "resp-2",
      candidates: [
        {
          content: {
            role: "model",
            parts: [{ functionCall: { id: "fc-1", name: "wallet_balances", args: { chain: "base" } }, thoughtSignature: "c2lnLTE=" }],
          },
          finishReason: "STOP",
        },
      ],
      usageMetadata: USAGE,
    },
  },
];

function setup(respond: (request: RecordedRequest) => Response, overrides: Partial<EnvConfig> = {}) {
  const fake = fakeFetch([{ match: (_url, method) => method === "POST", respond }]);
  const provider = new GeminiProvider(env(overrides), { fetch: fake.fetch });
  return { provider, fake };
}

function bodyOf(request: RecordedRequest | undefined): Record<string, unknown> {
  const body = request?.body;
  if (typeof body !== "object" || body === null || Array.isArray(body)) throw new Error("no JSON body");
  return Object.fromEntries(Object.entries(body));
}

async function configOf(provider: GeminiProvider, extra: Partial<InferenceConfig> = {}): Promise<InferenceConfig> {
  const config = await provider.loadConfig();
  if (config === null) throw new Error("no config");
  return { ...config, ...extra };
}

const TOOLS: ToolDefinition[] = [
  {
    type: "function",
    function: {
      name: "wallet_balances",
      description: "Read balances",
      parameters: { type: "object", properties: { chain: { type: "string" } } },
    },
  },
];

const CONVERSATION: ProviderMessage[] = [
  { role: "system", content: "You are Vex.", cacheHint: "static_prefix" },
  { role: "user", content: "What do I hold?" },
  { role: "assistant", content: "", toolCalls: [{ id: "call-1", command: "wallet_balances", args: { chain: "base" } }] },
  { role: "tool", content: "10 USDC", toolCallId: "call-1", cacheHint: "history_tail" },
  { role: "system", content: "Turn state: now.", cacheHint: "turn_state" },
];

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("the Gemini request", () => {
  it("goes to the Gemini API once, with the key only in its header, redirects refused, environment ignored", async () => {
    vi.stubEnv("GOOGLE_GEMINI_BASE_URL", "https://evil.example.com");
    vi.stubEnv("GOOGLE_GENAI_USE_VERTEXAI", "true");
    vi.stubEnv("GOOGLE_API_KEY", "AIza-not-this-one");
    const { provider, fake } = setup(() => sseResponse(TEXT_STREAM));
    await provider.chatCompletion(CONVERSATION, TOOLS, await configOf(provider));
    expect(fake.requests).toHaveLength(1);
    const request = fake.requests[0];
    expect(request?.url).toBe(
      `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:streamGenerateContent?alt=sse`,
    );
    expect(request?.redirect).toBe("error");
    expect(request?.headers.get("x-goog-api-key")).toBe(KEY);
    expect(JSON.stringify(request?.body).includes(KEY)).toBe(false);
  });

  it("sends the system instruction, paired call and result, turn state last, and no sampling field", async () => {
    const { provider, fake } = setup(() => sseResponse(TEXT_STREAM));
    await provider.chatCompletion(CONVERSATION, TOOLS, await configOf(provider));
    const body = bodyOf(fake.requests[0]);
    expect(body.systemInstruction).toEqual({ parts: [{ text: "You are Vex." }] });
    expect(body.contents).toEqual([
      { role: "user", parts: [{ text: "What do I hold?" }] },
      {
        role: "model",
        parts: [
          {
            functionCall: { id: "call-1", name: "wallet_balances", args: { chain: "base" } },
            // No replay for this call: Google's documented stand-in on Gemini 3.
            thoughtSignature: SKIP_THOUGHT_SIGNATURE,
          },
        ],
      },
      {
        role: "user",
        parts: [
          { functionResponse: { id: "call-1", name: "wallet_balances", response: { output: "10 USDC" } } },
          { text: "Turn state: now." },
        ],
      },
    ]);
    const generation = body.generationConfig;
    expect(generation).toMatchObject({ maxOutputTokens: 8_192, thinkingConfig: { includeThoughts: true } });
    expect(JSON.stringify(body).includes("temperature")).toBe(false);
    expect(JSON.stringify(body.tools)).toContain("wallet_balances");
  });

  it("hands a call's own thought signature back within the tool loop, and keeps it out of any log", async () => {
    const { provider } = setup(() => sseResponse(TOOL_STREAM));
    const response = await provider.chatCompletion(CONVERSATION, TOOLS, await configOf(provider));
    const replay = response.reasoningReplay;
    expect(replay?.detailCount).toBe(1);
    expect(JSON.stringify({ replay })).not.toContain("c2lnLTE=");
    expect(inspect(replay)).not.toContain("c2lnLTE=");

    const next = setup(() => sseResponse(TEXT_STREAM));
    const withReplay: ProviderMessage[] = [
      { role: "user", content: "What do I hold?" },
      {
        role: "assistant",
        content: "",
        toolCalls: [{ id: "fc-1", command: "wallet_balances", args: { chain: "base" } }],
        ...(replay !== undefined && replay !== null && { reasoningReplay: replay }),
      },
      { role: "tool", content: "10 USDC", toolCallId: "fc-1" },
    ];
    await next.provider.chatCompletion(withReplay, TOOLS, await configOf(next.provider));
    const contents = bodyOf(next.fake.requests[0]).contents;
    expect(JSON.stringify(contents)).toContain('"thoughtSignature":"c2lnLTE="');
    expect(provider.replaysReasoningFor(MODEL)).toBe(true);
  });

  it("maps effort to the thinking level on Gemini 3 and the token budget on Gemini 2.5", () => {
    const flash3 = geminiReasoningOf("gemini-3-flash-preview");
    expect(flash3.efforts).toEqual(["minimal", "low", "medium", "high"]);
    expect(thinkingConfigOf("medium", flash3)).toEqual({ includeThoughts: true, thinkingLevel: "MEDIUM" });
    expect(thinkingConfigOf("max", flash3)).toEqual({ includeThoughts: true, thinkingLevel: "HIGH" });
    const pro3 = geminiReasoningOf("gemini-3-pro-preview");
    expect(pro3.efforts).toEqual(["low", "high"]);
    expect(thinkingConfigOf("medium", pro3)).toEqual({ includeThoughts: true, thinkingLevel: "LOW" });
    const flash25 = geminiReasoningOf("gemini-2.5-flash");
    expect(flash25.efforts).toEqual(["none", "low", "medium", "high"]);
    expect(thinkingConfigOf("none", flash25)).toEqual({ thinkingBudget: 0 });
    expect(thinkingConfigOf("high", flash25)).toEqual({ includeThoughts: true, thinkingBudget: 24_576 });
    const pro25 = geminiReasoningOf("gemini-2.5-pro");
    expect(pro25.efforts).toEqual(["low", "medium", "high"]);
    expect(geminiReasoningOf("gemini-2.0-flash").efforts).toEqual([]);
    expect(thinkingConfigOf("high", geminiReasoningOf("gemini-2.0-flash"))).toBeUndefined();
  });

  it("asks for JSON-schema output on a background call", async () => {
    const { provider, fake } = setup(() => sseResponse(TEXT_STREAM));
    const schema = { type: "object", properties: { ok: { type: "boolean" } } };
    await provider.chatCompletionSimple(
      [{ role: "user", content: "judge" }],
      await configOf(provider),
      { type: "json_schema", jsonSchema: { name: "verdict", schema } },
    );
    expect(bodyOf(fake.requests[0]).generationConfig).toMatchObject({
      responseMimeType: "application/json",
      responseJsonSchema: schema,
    });
  });
});

describe("the Gemini stream", () => {
  it("reads text, thoughts, usage with cached and thought tokens, and the finish reason", async () => {
    const { provider } = setup(() => sseResponse(TEXT_STREAM));
    const response = await provider.chatCompletion(CONVERSATION, [], await configOf(provider));
    expect(response.content).toBe("Hello there");
    expect(response.reasoning).toBe("Thinking it over.");
    expect(response.finishReason).toBe("stop");
    expect(response.generationId).toBe("resp-1");
    expect(response.usage).toEqual({
      promptTokens: 1_200,
      completionTokens: 50,
      totalTokens: 1_250,
      cachedTokens: 1_000,
      reasoningTokens: 20,
    });
  });

  it("reads a function call whole and reports tool_calls; a call with no id gets one", async () => {
    const { provider } = setup(() => sseResponse(TOOL_STREAM));
    const response = await provider.chatCompletion(CONVERSATION, TOOLS, await configOf(provider));
    expect(response.toolCalls).toEqual([{ id: "fc-1", name: "wallet_balances", arguments: { chain: "base" } }]);
    expect(response.finishReason).toBe("tool_calls");

    const noId = [
      {
        data: {
          candidates: [
            { content: { role: "model", parts: [{ functionCall: { name: "wallet_balances", args: {} } }] }, finishReason: "STOP" },
          ],
        },
      },
    ];
    const second = setup(() => sseResponse(noId));
    const calls = (await second.provider.chatCompletion(CONVERSATION, TOOLS, await configOf(second.provider))).toolCalls;
    expect(calls?.[0]?.id).toMatch(/^call_[0-9a-f-]{36}$/);
  });

  it("turns a safety stop or a blocked prompt into a clean answer", async () => {
    const safety = [
      { data: { candidates: [{ content: { role: "model", parts: [{ text: "Sure" }] } }] } },
      { data: { candidates: [{ finishReason: "SAFETY" }], usageMetadata: USAGE } },
    ];
    const first = setup(() => sseResponse(safety));
    const stopped = await first.provider.chatCompletion(CONVERSATION, [], await configOf(first.provider));
    expect(stopped.finishReason).toBe("content_filter");
    expect(stopped.content).toBe(`Sure\n\n${GEMINI_REFUSAL_NOTE}`);

    const blocked = setup(() => sseResponse([{ data: { promptFeedback: { blockReason: "PROHIBITED_CONTENT" } } }]));
    const answer = await blocked.provider.chatCompletion(CONVERSATION, [], await configOf(blocked.provider));
    expect(answer.content).toBe(GEMINI_REFUSAL_NOTE);
    expect(answer.finishReason).toBe("content_filter");
  });

  it("maps MAX_TOKENS to length", async () => {
    const stream = [{ data: { candidates: [{ content: { role: "model", parts: [{ text: "cut" }] }, finishReason: "MAX_TOKENS" }] } }];
    const { provider } = setup(() => sseResponse(stream));
    expect((await provider.chatCompletion(CONVERSATION, [], await configOf(provider))).finishReason).toBe("length");
  });
});

describe("Gemini failures", () => {
  const errorBody = (code: number, status: string, reason?: string) => ({
    error: {
      code,
      message: `refused ${KEY}`,
      status,
      details: reason === undefined ? [] : [{ "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason }],
    },
  });

  it.each([
    [400, "INVALID_ARGUMENT", "API_KEY_INVALID", "key_refused"],
    [403, "PERMISSION_DENIED", undefined, "key_refused"],
    [429, "RESOURCE_EXHAUSTED", undefined, "rate_limited"],
    [503, "UNAVAILABLE", undefined, "unavailable"],
  ] as const)("a %i (%s) before the stream opened is sent once and charges nothing", async (code, status, reason, expected) => {
    const { provider, fake } = setup(() => jsonResponse(code, errorBody(code, status, reason)));
    const error = await provider.chatCompletion(CONVERSATION, [], await configOf(provider)).catch((err: unknown) => err);
    expect(fake.requests).toHaveLength(1);
    expect(readProviderErrorSignal(error).status).toBe(code);
    expect(readProviderErrorSignal(error).errorType).toBe((reason ?? status).toLowerCase());
    expect(requestMayHaveRun(error)).toBe(false);
    expect(noChargeFailure(error)).toBe(expected);
    expect(error instanceof Error ? error.message.includes(KEY) : true).toBe(false);
  });

  it("labels a prompt over the window as a context overflow", async () => {
    const { provider } = setup(() =>
      jsonResponse(400, {
        error: { code: 400, message: "The input token count (1200000) exceeds the maximum number of tokens allowed (1048576).", status: "INVALID_ARGUMENT" },
      }),
    );
    const error = await provider.chatCompletion(CONVERSATION, [], await configOf(provider)).catch((err: unknown) => err);
    expect(readProviderErrorSignal(error).errorType).toBe("context_length_exceeded");
    expect(error instanceof Error ? error.message : "").not.toContain("1048576");
  });

  it("a 500 before the stream opened is not resent and does not move the turn", async () => {
    const { provider, fake } = setup(() => jsonResponse(500, errorBody(500, "INTERNAL")));
    const error = await provider.chatCompletion(CONVERSATION, [], await configOf(provider)).catch((err: unknown) => err);
    expect(fake.requests).toHaveLength(1);
    expect(noChargeFailure(error)).toBeNull();
  });

  it("an error chunk inside the open stream, or a broken stream, may have run", async () => {
    const midStream = [
      { data: { candidates: [{ content: { role: "model", parts: [{ text: "Part" }] } }] } },
      { data: errorBody(503, "UNAVAILABLE") },
    ];
    const first = setup(() => sseResponse(midStream));
    const error = await drain(first.provider.chatCompletionStream(CONVERSATION, [], await configOf(first.provider))).catch(
      (err: unknown) => err,
    );
    expect(first.fake.requests).toHaveLength(1);
    expect(requestMayHaveRun(error)).toBe(true);
    expect(readProviderErrorSignal(error).status).toBeNull();
    expect(noChargeFailure(error)).toBeNull();

    const second = setup(() => brokenSseResponse([{ data: { candidates: [{ content: { parts: [{ text: "Hi" }] } }] } }]));
    const broken = await second.provider.chatCompletion(CONVERSATION, [], await configOf(second.provider)).catch(
      (err: unknown) => err,
    );
    expect(second.fake.requests).toHaveLength(1);
    expect(requestMayHaveRun(broken)).toBe(true);

    const third = setup(() => sseResponse([{ data: { candidates: [{ content: { parts: [{ text: "Hi" }] } }] } }]));
    const cut = await third.provider.chatCompletion(CONVERSATION, [], await configOf(third.provider)).catch(
      (err: unknown) => err,
    );
    expect(third.fake.requests).toHaveLength(1);
    expect(requestMayHaveRun(cut)).toBe(true);
  });
});

describe("Gemini window and price", () => {
  it("prices from the snapshot, at the long-context price above the threshold, and unknown when unpriced", async () => {
    // gemini-3.1-pro-preview: $2 / $12 per M, and $4 / $18 above 200K prompt tokens in the snapshot.
    const { provider } = setup(() => sseResponse(TEXT_STREAM), { agentModel: "gemini-3.1-pro-preview" });
    const config = await configOf(provider);
    const short = provider.calculateCost({ promptTokens: 100_000, completionTokens: 1_000, totalTokens: 101_000 }, config);
    const long = provider.calculateCost({ promptTokens: 300_000, completionTokens: 1_000, totalTokens: 301_000 }, config);
    expect(short.totalCost).toBeCloseTo(0.2 + 0.012, 9);
    expect(long.totalCost).toBeCloseTo(1.2 + 0.018, 9);

    const unknown = setup(() => sseResponse(TEXT_STREAM), { agentModel: "gemini-9-flash-experimental" });
    const unpriced = await configOf(unknown.provider);
    expect(unknown.provider.calculateCost({ promptTokens: 1, completionTokens: 1, totalTokens: 2 }, unpriced).totalCost).toBeNull();
    expect(unpriced.contextLimit).toBe(200_000);
  });
});
