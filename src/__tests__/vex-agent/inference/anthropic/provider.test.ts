/**
 * The direct Anthropic adapter against a recorded fake `fetch` (no network,
 * fake keys). Pins the request it sends (system prompt, cache breakpoints,
 * tool pairing, reasoning, no sampling fields), the stream it reads (text,
 * thinking, tools, usage with cache reads and writes, stop reasons, a clean
 * refusal), and the never-resend error rules the key failover depends on.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { clearAnthropicModelCache } from "@vex-agent/inference/anthropic/models.js";
import { AnthropicProvider } from "@vex-agent/inference/anthropic/provider.js";
import { ANTHROPIC_REFUSAL_NOTE } from "@vex-agent/inference/anthropic/stream.js";
import type { EnvConfig } from "@vex-agent/inference/config.js";
import { noChargeFailure } from "@vex-agent/inference/key-failover.js";
import { TOOL_RESULT_PLACEHOLDER_CONTENT } from "@vex-agent/inference/native/transcript.js";
import { readProviderErrorSignal, requestMayHaveRun } from "@vex-agent/inference/provider-error.js";
import type { InferenceConfig, ProviderMessage, ToolDefinition } from "@vex-agent/inference/types.js";
import {
  brokenSseResponse,
  drain,
  fakeFetch,
  jsonResponse,
  sseResponse,
  type FakeRoute,
  type RecordedRequest,
} from "../native/fake-fetch.js";

// A fake key, built at run time so no key-shaped literal sits in source.
const KEY = `sk-ant-api03-${"f".repeat(40)}`;
const MODEL = "claude-sonnet-5-5";

function env(overrides: Partial<EnvConfig> = {}): EnvConfig {
  return {
    agentProvider: "anthropic",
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
    modelContextWindow: null,
    nativeApiKey: KEY,
    ...overrides,
  };
}

const support = (supported: boolean) => ({ supported });

function modelInfo(id: string, options: { disabled?: boolean; betweenTools?: boolean; structured?: boolean } = {}) {
  return {
    id,
    type: "model",
    display_name: "Claude Sonnet 5.5",
    created_at: "2026-10-01T00:00:00Z",
    deprecated_at: null,
    retires_at: null,
    lifecycle: "active",
    line: "sonnet",
    max_input_tokens: 1_000_000,
    max_tokens: 128_000,
    capabilities: {
      async_tools: support(false),
      batch: support(true),
      citations: support(true),
      code_execution: support(false),
      context_management: { supported: false, clear_thinking_20251015: null, clear_tool_uses_20250919: null, compact_20260112: null },
      effort: { supported: true, low: support(true), medium: support(true), high: support(true), xhigh: support(true), max: support(true) },
      image_input: support(true),
      pdf_input: support(true),
      server_tools: { supported: false, code_execution: support(false), web_search: support(false) },
      structured_outputs: support(options.structured ?? true),
      thinking: {
        supported: true,
        types: {
          adaptive: support(true),
          between_tools: support(options.betweenTools ?? true),
          disabled: support(options.disabled ?? false),
          enabled: support(false),
        },
      },
    },
  };
}

function messageStart(usage: Record<string, number> = {}) {
  return {
    event: "message_start",
    data: {
      type: "message_start",
      message: {
        id: "msg_01",
        type: "message",
        role: "assistant",
        model: MODEL,
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: {
          input_tokens: 100,
          output_tokens: 1,
          cache_read_input_tokens: 0,
          cache_creation_input_tokens: 0,
          ...usage,
        },
      },
    },
  };
}

const blockStart = (index: number, block: Record<string, unknown>) => ({
  event: "content_block_start",
  data: { type: "content_block_start", index, content_block: block },
});
const blockDelta = (index: number, delta: Record<string, unknown>) => ({
  event: "content_block_delta",
  data: { type: "content_block_delta", index, delta },
});
const blockStop = (index: number) => ({ event: "content_block_stop", data: { type: "content_block_stop", index } });
const messageDelta = (stopReason: string, usage: Record<string, unknown>) => ({
  event: "message_delta",
  data: {
    type: "message_delta",
    delta: { stop_reason: stopReason, stop_sequence: null, stop_details: null, container: null },
    usage: {
      input_tokens: null,
      cache_read_input_tokens: null,
      cache_creation_input_tokens: null,
      server_tool_use: null,
      output_tokens_details: null,
      ...usage,
    },
  },
});
const messageStop = { event: "message_stop", data: { type: "message_stop" } };

const TEXT_STREAM = [
  messageStart({ cache_read_input_tokens: 4_000, cache_creation_input_tokens: 500 }),
  blockStart(0, { type: "thinking", thinking: "", signature: "" }),
  blockDelta(0, { type: "thinking_delta", thinking: "Checking." }),
  blockDelta(0, { type: "signature_delta", signature: "sig" }),
  blockStop(0),
  blockStart(1, { type: "text", text: "" }),
  blockDelta(1, { type: "text_delta", text: "Hello" }),
  blockDelta(1, { type: "text_delta", text: " there" }),
  blockStop(1),
  messageDelta("end_turn", { output_tokens: 40, output_tokens_details: { thinking_tokens: 12 } }),
  messageStop,
];

const TOOL_STREAM = [
  messageStart(),
  blockStart(0, { type: "text", text: "" }),
  blockDelta(0, { type: "text_delta", text: "Let me look." }),
  blockStop(0),
  blockStart(1, { type: "tool_use", id: "toolu_01", name: "wallet_balances", input: {}, caller: { type: "direct" } }),
  blockDelta(1, { type: "input_json_delta", partial_json: '{"chain":' }),
  blockDelta(1, { type: "input_json_delta", partial_json: '"base"}' }),
  blockStop(1),
  messageDelta("tool_use", { output_tokens: 30 }),
  messageStop,
];

function routes(messages: FakeRoute["respond"], info = modelInfo(MODEL)): FakeRoute[] {
  return [
    {
      match: (url, method) => method === "GET" && url.pathname.startsWith("/v1/models/"),
      respond: () => jsonResponse(200, info),
    },
    { match: (url, method) => method === "POST" && url.pathname === "/v1/messages", respond: messages },
  ];
}

function setup(messages: FakeRoute["respond"], info = modelInfo(MODEL), overrides: Partial<EnvConfig> = {}) {
  const fake = fakeFetch(routes(messages, info));
  const provider = new AnthropicProvider(env(overrides), { fetch: fake.fetch });
  return { provider, fake };
}

function posts(requests: readonly RecordedRequest[]): RecordedRequest[] {
  return requests.filter((request) => request.method === "POST");
}

function bodyOf(request: RecordedRequest | undefined): Record<string, unknown> {
  const body = request?.body;
  if (typeof body !== "object" || body === null || Array.isArray(body)) throw new Error("no JSON body");
  return Object.fromEntries(Object.entries(body));
}

async function configOf(provider: AnthropicProvider, extra: Partial<InferenceConfig> = {}): Promise<InferenceConfig> {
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
  { role: "system", content: "Summary so far.", cacheHint: "summary" },
  { role: "user", content: "What do I hold?" },
  { role: "assistant", content: "", toolCalls: [{ id: "call.1", command: "wallet_balances", args: { chain: "base" } }] },
  { role: "tool", content: "10 USDC", toolCallId: "call.1", cacheHint: "history_tail" },
  { role: "system", content: "Turn state: now.", cacheHint: "turn_state" },
];

beforeEach(() => {
  clearAnthropicModelCache();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("the Anthropic request", () => {
  it("goes to api.anthropic.com once, with the key only in its auth header and redirects refused", async () => {
    vi.stubEnv("ANTHROPIC_BASE_URL", "https://evil.example.com");
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-ant-not-this-one");
    const { provider, fake } = setup(() => sseResponse(TEXT_STREAM));
    await provider.chatCompletion(CONVERSATION, TOOLS, await configOf(provider));
    const sent = posts(fake.requests);
    expect(sent).toHaveLength(1);
    const request = sent[0];
    expect(request?.url).toBe("https://api.anthropic.com/v1/messages");
    expect(request?.redirect).toBe("error");
    expect(request?.headers.get("authorization")).toBe(`Bearer ${KEY}`);
    expect(request?.url.includes(KEY)).toBe(false);
    expect(JSON.stringify(request?.body).includes(KEY)).toBe(false);
  });

  it("puts the leading system messages in `system`, caches the stable prefix and the history tail, and keeps turn state last", async () => {
    const { provider, fake } = setup(() => sseResponse(TEXT_STREAM));
    await provider.chatCompletion(CONVERSATION, TOOLS, await configOf(provider));
    const body = bodyOf(posts(fake.requests)[0]);
    expect(body.system).toEqual([
      { type: "text", text: "You are Vex.", cache_control: { type: "ephemeral" } },
      { type: "text", text: "Summary so far." },
    ]);
    expect(body.messages).toEqual([
      { role: "user", content: [{ type: "text", text: "What do I hold?" }] },
      {
        role: "assistant",
        content: [{ type: "tool_use", id: "toolu_vex_call_1", name: "wallet_balances", input: { chain: "base" } }],
      },
      {
        role: "user",
        content: [
          { type: "tool_result", tool_use_id: "toolu_vex_call_1", content: "10 USDC", cache_control: { type: "ephemeral" } },
          { type: "text", text: "Turn state: now." },
        ],
      },
    ]);
    expect(body.tools).toEqual([
      {
        name: "wallet_balances",
        description: "Read balances",
        input_schema: { type: "object", properties: { chain: { type: "string" } }, additionalProperties: false },
      },
    ]);
    expect(body.stream).toBe(true);
    expect(body.max_tokens).toBe(8_192);
    for (const field of ["temperature", "top_p", "top_k"]) expect(body).not.toHaveProperty(field);
  });

  it("answers a missing tool result with the placeholder and never leaves the last turn to the assistant", async () => {
    const { provider, fake } = setup(() => sseResponse(TEXT_STREAM));
    await provider.chatCompletion(
      [
        { role: "user", content: "go" },
        { role: "assistant", content: "Working.", toolCalls: [{ id: "toolu_a", command: "wallet_balances", args: {} }] },
      ],
      TOOLS,
      await configOf(provider),
    );
    const messages = bodyOf(posts(fake.requests)[0]).messages;
    expect(messages).toEqual([
      { role: "user", content: [{ type: "text", text: "go" }] },
      {
        role: "assistant",
        content: [
          { type: "text", text: "Working." },
          { type: "tool_use", id: "toolu_a", name: "wallet_balances", input: {} },
        ],
      },
      {
        role: "user",
        content: [
          { type: "tool_result", tool_use_id: "toolu_a", content: TOOL_RESULT_PLACEHOLDER_CONTENT },
        ],
      },
    ]);
  });

  it("maps an effort to adaptive thinking with a summarized display, and Off to the model's off switch", async () => {
    const { provider, fake } = setup(() => sseResponse(TEXT_STREAM), modelInfo(MODEL, { disabled: false, betweenTools: true }));
    const config = await configOf(provider);
    expect(config.supportsReasoningEffort).toBe(true);
    expect(config.reasoningSupport?.efforts).toEqual(["none", "low", "medium", "high", "xhigh", "max"]);

    await provider.chatCompletion(CONVERSATION, [], { ...config, reasoningEffort: "high" });
    await provider.chatCompletion(CONVERSATION, [], { ...config, reasoningEffort: "none" });
    await provider.chatCompletion(CONVERSATION, [], config);
    const [high, off, unset] = posts(fake.requests).map(bodyOf);
    expect(high?.thinking).toEqual({ type: "adaptive", display: "summarized" });
    expect(high?.output_config).toEqual({ effort: "high" });
    expect(off?.thinking).toEqual({ type: "between_tools" });
    expect(off).not.toHaveProperty("output_config");
    // No effort chosen on a model that thinks by default: only the display.
    expect(unset?.thinking).toEqual({ type: "adaptive", display: "summarized" });
    expect(unset).not.toHaveProperty("output_config");
    for (const body of [high, off, unset]) expect(JSON.stringify(body).includes("budget_tokens")).toBe(false);
  });

  it("offers no Off on a model that always thinks, and sends no effort when capabilities are unknown", async () => {
    const always = setup(() => sseResponse(TEXT_STREAM), modelInfo(MODEL, { disabled: false, betweenTools: false }));
    expect((await configOf(always.provider)).reasoningSupport?.efforts).toEqual(["low", "medium", "high", "xhigh", "max"]);

    const fake = fakeFetch([
      { match: (url) => url.pathname.startsWith("/v1/models/"), respond: () => jsonResponse(500, { error: {} }) },
      { match: (url) => url.pathname === "/v1/messages", respond: () => sseResponse(TEXT_STREAM) },
    ]);
    const unknown = new AnthropicProvider(env({ agentModel: "claude-opus-4-8" }), { fetch: fake.fetch });
    const config = await configOf(unknown, { reasoningEffort: "high" });
    expect(config.supportsReasoningEffort).toBe(false);
    await unknown.chatCompletion(CONVERSATION, [], config);
    const body = bodyOf(posts(fake.requests)[0]);
    expect(body).not.toHaveProperty("thinking");
    expect(body).not.toHaveProperty("output_config");
  });

  it("asks for JSON-schema output on a background call when the model supports it", async () => {
    const { provider, fake } = setup(() => sseResponse(TEXT_STREAM));
    const schema = { type: "object", properties: { ok: { type: "boolean" } } };
    await provider.chatCompletionSimple(
      [{ role: "user", content: "judge" }],
      await configOf(provider),
      { type: "json_schema", jsonSchema: { name: "verdict", schema } },
    );
    expect(bodyOf(posts(fake.requests)[0]).output_config).toEqual({ format: { type: "json_schema", schema } });
  });
});

describe("the Anthropic stream", () => {
  it("reads text, thinking, usage with cache reads and writes, and the finish reason", async () => {
    const { provider } = setup(() => sseResponse(TEXT_STREAM));
    const response = await provider.chatCompletion(CONVERSATION, [], await configOf(provider));
    expect(response.content).toBe("Hello there");
    expect(response.reasoning).toBe("Checking.");
    expect(response.finishReason).toBe("stop");
    expect(response.generationId).toBe("msg_01");
    expect(response.usage).toEqual({
      promptTokens: 4_600,
      completionTokens: 40,
      totalTokens: 4_640,
      cachedTokens: 4_000,
      cacheWriteTokens: 500,
      reasoningTokens: 12,
    });
  });

  it("assembles a streamed tool call and reports tool_calls", async () => {
    const { provider } = setup(() => sseResponse(TOOL_STREAM));
    const chunks = await drain(provider.chatCompletionStream(CONVERSATION, TOOLS, await configOf(provider)));
    expect(chunks.filter((chunk) => chunk.type === "tool_call_delta")).toEqual([
      { type: "tool_call_delta", toolCallIndex: 0, toolCallId: "toolu_01", toolCallName: "wallet_balances" },
      { type: "tool_call_delta", toolCallIndex: 0, toolCallArgsDelta: '{"chain":' },
      { type: "tool_call_delta", toolCallIndex: 0, toolCallArgsDelta: '"base"}' },
    ]);
    const response = await provider.chatCompletion(CONVERSATION, TOOLS, await configOf(provider));
    expect(response.toolCalls).toEqual([{ id: "toolu_01", name: "wallet_balances", arguments: { chain: "base" } }]);
    expect(response.finishReason).toBe("tool_calls");
    expect(response.malformedToolCallCount).toBe(0);
  });

  it("keeps message_start's input figures when message_delta leaves them out", async () => {
    const sparse = [
      ...TEXT_STREAM.slice(0, -2),
      { event: "message_delta", data: { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 7 } } },
      messageStop,
    ];
    const { provider } = setup(() => sseResponse(sparse));
    const response = await provider.chatCompletion(CONVERSATION, [], await configOf(provider));
    expect(response.usage).toMatchObject({ promptTokens: 4_600, completionTokens: 7, cachedTokens: 4_000, cacheWriteTokens: 500 });
    expect(response.finishReason).toBe("stop");
  });

  it("maps max_tokens to length", async () => {
    const stream = [...TEXT_STREAM.slice(0, -2), messageDelta("max_tokens", { output_tokens: 8_192 }), messageStop];
    const { provider } = setup(() => sseResponse(stream));
    expect((await provider.chatCompletion(CONVERSATION, [], await configOf(provider))).finishReason).toBe("length");
  });

  it("turns a refusal into a clean answer and never lets its tool call through", async () => {
    const refused = [...TOOL_STREAM.slice(0, -2), messageDelta("refusal", { output_tokens: 10 }), messageStop];
    const { provider } = setup(() => sseResponse(refused));
    const response = await provider.chatCompletion(CONVERSATION, TOOLS, await configOf(provider));
    expect(response.finishReason).toBe("content_filter");
    expect(response.content).toBe(`Let me look.\n\n${ANTHROPIC_REFUSAL_NOTE}`);
    expect(response.toolCalls).toBeNull();
    expect(response.malformedToolCallCount).toBe(1);
  });
});

describe("Anthropic failures", () => {
  it.each([
    [401, "key_refused"],
    [403, "key_refused"],
    [429, "rate_limited"],
    [529, "unavailable"],
    [500, "unavailable"],
    [502, "unavailable"],
    [504, "unavailable"],
  ])("a %i before the stream opened is sent once and charges nothing (%s)", async (status, reason) => {
    const { provider, fake } = setup(() =>
      jsonResponse(status, { type: "error", error: { type: "api_error", message: `bad key ${KEY}` } }),
    );
    const error = await provider.chatCompletion(CONVERSATION, [], await configOf(provider)).catch((err: unknown) => err);
    expect(posts(fake.requests)).toHaveLength(1);
    expect(error).toBeInstanceOf(Error);
    expect(readProviderErrorSignal(error).status).toBe(status);
    expect(requestMayHaveRun(error)).toBe(false);
    expect(noChargeFailure(error)).toBe(reason);
    expect(error instanceof Error ? error.message.includes(KEY) : true).toBe(false);
  });

  it("labels a prompt over the window as a context overflow, without keeping the API's text", async () => {
    const { provider } = setup(() =>
      jsonResponse(400, { type: "error", error: { type: "invalid_request_error", message: "prompt is too long: 1200000 tokens > 1000000 maximum" } }),
    );
    const error = await provider.chatCompletion(CONVERSATION, [], await configOf(provider)).catch((err: unknown) => err);
    expect(readProviderErrorSignal(error).errorType).toBe("context_length_exceeded");
    expect(error instanceof Error ? error.message : "").not.toContain("1200000");
  });

  it("a 400 is the caller's to see, and never moves the turn", async () => {
    const { provider } = setup(() => jsonResponse(400, { type: "error", error: { type: "invalid_request_error", message: "no" } }));
    const error = await provider.chatCompletion(CONVERSATION, [], await configOf(provider)).catch((err: unknown) => err);
    expect(readProviderErrorSignal(error).status).toBe(400);
    expect(readProviderErrorSignal(error).errorType).toBe("invalid_request_error");
    expect(noChargeFailure(error)).toBeNull();
  });

  it("an error event inside the open stream may have run: no status, never resent, never moved", async () => {
    const stream = [
      messageStart(),
      blockStart(0, { type: "text", text: "" }),
      blockDelta(0, { type: "text_delta", text: "Partial" }),
      { event: "error", data: { type: "error", error: { type: "overloaded_error", message: "Overloaded" } } },
    ];
    const { provider, fake } = setup(() => sseResponse(stream));
    const error = await drain(provider.chatCompletionStream(CONVERSATION, [], await configOf(provider))).catch(
      (err: unknown) => err,
    );
    expect(posts(fake.requests)).toHaveLength(1);
    expect(requestMayHaveRun(error)).toBe(true);
    expect(readProviderErrorSignal(error).status).toBeNull();
    expect(readProviderErrorSignal(error).errorType).toBe("overloaded_error");
    expect(noChargeFailure(error)).toBeNull();
  });

  it("a stream that breaks off, or ends without message_stop, may have run", async () => {
    const broken = setup(() => brokenSseResponse([messageStart(), blockStart(0, { type: "text", text: "Hi" })]));
    const brokeOff = await broken.provider
      .chatCompletion(CONVERSATION, [], await configOf(broken.provider))
      .catch((err: unknown) => err);
    expect(requestMayHaveRun(brokeOff)).toBe(true);
    expect(noChargeFailure(brokeOff)).toBeNull();

    const cut = setup(() => sseResponse(TEXT_STREAM.slice(0, -1)));
    const ended = await cut.provider.chatCompletion(CONVERSATION, [], await configOf(cut.provider)).catch((err: unknown) => err);
    expect(requestMayHaveRun(ended)).toBe(true);
    expect(posts(cut.fake.requests)).toHaveLength(1);
  });

  it("a Stop is an AbortError and never moves the turn", async () => {
    const controller = new AbortController();
    controller.abort();
    const { provider } = setup(() => sseResponse(TEXT_STREAM));
    const error = await provider
      .chatCompletion(CONVERSATION, [], await configOf(provider), undefined, controller.signal)
      .catch((err: unknown) => err);
    expect(error instanceof Error ? error.name : null).toBe("AbortError");
    expect(noChargeFailure(error)).toBeNull();
  });
});

describe("Anthropic window and price", () => {
  it("takes the window and price from the snapshot, and reports an unpriced model's cost as unknown", async () => {
    const { provider } = setup(() => sseResponse(TEXT_STREAM));
    const config = await configOf(provider);
    expect(config.contextLimit).toBe(200_000);
    expect(config.inputPricePerM).toBeGreaterThan(0);
    const usage = { promptTokens: 1_000, completionTokens: 100, totalTokens: 1_100 };
    expect(provider.calculateCost(usage, config).totalCost).toBeGreaterThan(0);

    const unknown = setup(() => sseResponse(TEXT_STREAM), modelInfo("claude-unlisted-9"), { agentModel: "claude-unlisted-9" });
    const unpriced = await configOf(unknown.provider);
    expect(unknown.provider.calculateCost(usage, unpriced).totalCost).toBeNull();
    // The window falls back to the Models API's figure, under the operator's limit.
    expect(unpriced.contextLimit).toBe(200_000);
    expect((await unknown.provider.describeModel("claude-unlisted-9"))?.contextWindow).toBe(1_000_000);
  });

  it("does not replay reasoning, and has no balance", async () => {
    const { provider } = setup(() => sseResponse(TEXT_STREAM));
    expect(provider.replaysReasoningFor()).toBe(false);
    expect(await provider.getBalance()).toBeNull();
  });
});
