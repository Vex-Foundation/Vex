/**
 * OpenAI-compatible request bodies: one wire snapshot per preset, plus the
 * rules each preset quirk and the OpenRouter-only strip must keep.
 */

import { describe, expect, it } from "vitest";

import { buildOpenAICompatibleBody } from "@vex-agent/inference/openai-compatible/params.js";
import {
  getOpenAICompatiblePreset,
  listOpenAICompatiblePresets,
} from "@vex-agent/inference/openai-compatible/presets.js";
import type { InferenceConfig, ProviderMessage, ToolDefinition } from "@vex-agent/inference/types.js";

const CONFIG: InferenceConfig = {
  provider: "openai-compatible",
  model: "test-model",
  contextLimit: 128_000,
  maxOutputTokens: 4096,
  inputPricePerM: 0,
  outputPricePerM: 0,
  priceCurrency: "USD",
  cachePricePerM: null,
  cacheWritePricePerM: null,
  reasoningPricePerM: null,
  supportsReasoningEffort: false,
  // OpenRouter-only levers that must never reach another vendor.
  endpointTag: "some-endpoint",
};

const MESSAGES: ProviderMessage[] = [
  { role: "system", content: "SYS", cacheHint: "static_prefix" },
  { role: "user", content: "what is my SOL balance?", cacheHint: "history_tail" },
  {
    role: "assistant",
    content: "",
    toolCalls: [{ id: "call_1", command: "wallet_balances", args: { chain: "solana" } }],
  },
  { role: "tool", content: "{\"sol\":1.5}", toolCallId: "call_1" },
];

const TOOLS: ToolDefinition[] = [
  {
    type: "function",
    function: {
      name: "wallet_balances",
      description: "Read balances",
      parameters: { type: "object", properties: { chain: { type: "string" } }, required: ["chain"] },
    },
  },
];

const SCHEMA_FORMAT = {
  type: "json_schema" as const,
  jsonSchema: { name: "out", strict: true, schema: { type: "object", properties: { a: { type: "string" } } } },
};

describe("buildOpenAICompatibleBody", () => {
  it.each(listOpenAICompatiblePresets().map((p) => [p.id, p] as const))(
    "%s: the streamed wire request with tools",
    (_id, preset) => {
      expect(
        buildOpenAICompatibleBody({ preset, messages: MESSAGES, tools: TOOLS, config: CONFIG, stream: true }),
      ).toMatchSnapshot();
    },
  );

  it.each(listOpenAICompatiblePresets().map((p) => [p.id, p] as const))(
    "%s: the buffered wire request with structured output",
    (_id, preset) => {
      expect(
        buildOpenAICompatibleBody({
          preset,
          messages: [{ role: "user", content: "Return JSON." }],
          tools: [],
          config: CONFIG,
          stream: false,
          responseFormat: SCHEMA_FORMAT,
        }),
      ).toMatchSnapshot();
    },
  );

  it("never sends an OpenRouter-only lever, cache markup or reasoning replay", () => {
    for (const preset of listOpenAICompatiblePresets()) {
      const body = buildOpenAICompatibleBody({
        preset,
        messages: [
          ...MESSAGES,
          {
            role: "assistant",
            content: "",
            toolCalls: [{ id: "call_2", command: "wallet_balances", args: {} }],
            reasoningReplay: { detailCount: 1, byteLength: 40, toJSON: () => "[{\"type\":\"reasoning.text\"}]" },
          },
        ],
        tools: TOOLS,
        config: { ...CONFIG, reasoningEffort: "high", supportsReasoningEffort: true },
        stream: true,
      });
      const json = JSON.stringify(body);
      for (const field of ["\"provider\"", "\"session_id\"", "\"plugins\"", "\"reasoning\"", "cache_control", "reasoning_details", "some-endpoint"]) {
        expect(json).not.toContain(field);
      }
    }
  });

  it("puts the output cap under the preset's spelling, once", () => {
    const openai = buildOpenAICompatibleBody({ preset: getOpenAICompatiblePreset("openai"), messages: MESSAGES, tools: [], config: CONFIG, stream: false });
    expect(openai.max_completion_tokens).toBe(4096);
    expect(openai).not.toHaveProperty("max_tokens");
    const deepseek = buildOpenAICompatibleBody({ preset: getOpenAICompatiblePreset("deepseek"), messages: MESSAGES, tools: [], config: CONFIG, stream: false });
    expect(deepseek.max_tokens).toBe(4096);
    expect(deepseek).not.toHaveProperty("max_completion_tokens");
  });

  it("downgrades json_schema to json_object where the preset needs it", () => {
    const args = { messages: MESSAGES, tools: [], config: CONFIG, stream: false, responseFormat: SCHEMA_FORMAT };
    expect(buildOpenAICompatibleBody({ ...args, preset: getOpenAICompatiblePreset("deepseek") }).response_format)
      .toEqual({ type: "json_object" });
    expect(buildOpenAICompatibleBody({ ...args, preset: getOpenAICompatiblePreset("openai") }).response_format)
      .toMatchObject({ type: "json_schema", json_schema: { name: "out", strict: true } });
  });

  it("sends the explicit reasoning effort only when the model takes one", () => {
    const preset = getOpenAICompatiblePreset("openai");
    const base = { preset, messages: MESSAGES, tools: [], stream: false };
    expect(buildOpenAICompatibleBody({ ...base, config: { ...CONFIG, reasoningEffort: "low", supportsReasoningEffort: true } }).reasoning_effort).toBe("low");
    expect(buildOpenAICompatibleBody({ ...base, config: { ...CONFIG, reasoningEffort: "low" } })).not.toHaveProperty("reasoning_effort");
    expect(buildOpenAICompatibleBody({ ...base, config: { ...CONFIG, supportsReasoningEffort: true } })).not.toHaveProperty("reasoning_effort");
  });

  it("asks for the stream usage chunk only where the preset allows it, and only on a stream", () => {
    const args = { messages: MESSAGES, tools: [], config: CONFIG };
    expect(buildOpenAICompatibleBody({ ...args, preset: getOpenAICompatiblePreset("groq"), stream: true }).stream_options)
      .toEqual({ include_usage: true });
    expect(buildOpenAICompatibleBody({ ...args, preset: getOpenAICompatiblePreset("groq"), stream: false })).not.toHaveProperty("stream_options");
    expect(buildOpenAICompatibleBody({ ...args, preset: getOpenAICompatiblePreset("mistral"), stream: true })).not.toHaveProperty("stream_options");
  });

  it("preset extras never override a field the builder set", () => {
    const preset = { ...getOpenAICompatiblePreset("custom"), extraBody: { model: "hijack", keep_alive: "5m" } };
    const body = buildOpenAICompatibleBody({ preset, messages: MESSAGES, tools: [], config: CONFIG, stream: false });
    expect(body.model).toBe("test-model");
    expect(body.keep_alive).toBe("5m");
  });

  it("pairs every tool call with a result, as the OpenRouter path does", () => {
    const body = buildOpenAICompatibleBody({
      preset: getOpenAICompatiblePreset("groq"),
      messages: [
        { role: "user", content: "go" },
        { role: "assistant", content: "", toolCalls: [{ id: "call_9", command: "wallet_balances", args: {} }] },
      ],
      tools: TOOLS,
      config: CONFIG,
      stream: false,
    });
    expect(body.messages).toEqual([
      { role: "user", content: "go" },
      expect.objectContaining({ role: "assistant", tool_calls: [expect.objectContaining({ id: "call_9" })] }),
      expect.objectContaining({ role: "tool", tool_call_id: "call_9" }),
    ]);
  });
});
