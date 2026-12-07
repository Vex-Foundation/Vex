/**
 * The OpenAI-compatible provider behind the contract, against a REAL local
 * Chat Completions server (`helpers/sse-chat-server.ts`, a Custom endpoint on
 * 127.0.0.1). Pins:
 *   - chat, stream, simple and structured calls map to and from the wire;
 *   - a malformed tool call is dropped and counted on both paths, so the turn
 *     loop refuses the batch before any dispatch;
 *   - a failed stream is never answered with a second, buffered paid call;
 *   - the cost of an unpriced model is unknown (null), never 0;
 *   - there is no session routing hook.
 */

import { afterEach, describe, expect, it, vi } from "vitest";

import { loadEnvConfig } from "@vex-agent/inference/config.js";
import { OpenAICompatibleProvider } from "@vex-agent/inference/openai-compatible/provider.js";
import { runStreamingInference } from "@vex-agent/inference/stream-consumer.js";
import type { InferenceConfig, ProviderMessage, ToolDefinition } from "@vex-agent/inference/types.js";
import {
  completionBody,
  contentChunk,
  finishChunk,
  startSseChatServer,
  toolCallChunk,
  usageChunk,
  type ChatHandler,
  type SseChatServer,
} from "../../../helpers/sse-chat-server.js";

let server: SseChatServer | null = null;

afterEach(async () => {
  await server?.close();
  server = null;
  vi.unstubAllEnvs();
});

async function providerFor(...handlers: ChatHandler[]): Promise<OpenAICompatibleProvider> {
  server = await startSseChatServer(handlers);
  vi.stubEnv("AGENT_PROVIDER", "openai-compatible");
  vi.stubEnv("AGENT_PROVIDER_PRESET", "custom");
  vi.stubEnv("AGENT_BASE_URL", `${server.url}/v1`);
  vi.stubEnv("AGENT_MODEL", "local-model");
  vi.stubEnv("AGENT_MODEL_CONTEXT_WINDOW", "32768");
  vi.stubEnv("CUSTOM_MODEL_API_KEY", "sk-custom");
  return new OpenAICompatibleProvider(loadEnvConfig());
}

function requireServer(): SseChatServer {
  if (server === null) throw new Error("no server");
  return server;
}

async function configOf(provider: OpenAICompatibleProvider): Promise<InferenceConfig> {
  const config = await provider.loadConfig();
  if (config === null) throw new Error("no config");
  return config;
}

const MESSAGES: ProviderMessage[] = [{ role: "user", content: "balance?" }];
const TOOLS: ToolDefinition[] = [
  {
    type: "function",
    function: { name: "wallet_balances", description: "Read balances", parameters: { type: "object", properties: {} } },
  },
];

function toolCallCompletion(calls: readonly Record<string, unknown>[]): Record<string, unknown> {
  return {
    id: "gen-1",
    object: "chat.completion",
    choices: [{ index: 0, finish_reason: "tool_calls", message: { role: "assistant", content: null, tool_calls: calls } }],
    usage: { prompt_tokens: 20, completion_tokens: 5, total_tokens: 25 },
  };
}

describe("OpenAICompatibleProvider", () => {
  it("has no session routing hook, no balance, and names itself by the preset", async () => {
    const provider = await providerFor(async (r) => r.json(200, completionBody("ok")));
    expect(provider.id).toBe("openai-compatible");
    expect(provider.displayName).toBe("Custom endpoint");
    expect("sessionRouting" in provider).toBe(false);
    expect(await provider.getBalance()).toBeNull();
  });

  it("loads a config with the user-given window and describes an unpriced model", async () => {
    const provider = await providerFor(async (r) => r.json(200, completionBody("ok")));
    const config = await configOf(provider);
    expect(config).toMatchObject({ provider: "openai-compatible", model: "local-model", contextLimit: 32_768 });
    expect(await provider.describeModel("local-model")).toMatchObject({ contextWindow: 32_768, price: null, supportsTools: null });
  });

  it("an unpriced model's cost is unknown, never zero", async () => {
    const provider = await providerFor(async (r) => r.json(200, completionBody("ok")));
    const cost = provider.calculateCost({ promptTokens: 1000, completionTokens: 100, totalTokens: 1100 }, await configOf(provider));
    expect(cost.totalCost).toBeNull();
  });

  it("measures the exact request body for the pre-inference ceiling", async () => {
    const provider = await providerFor(async (r) => r.json(200, completionBody("ok")));
    const bytes = provider.measureRequestBodyBytes({ messages: MESSAGES, tools: TOOLS, config: await configOf(provider) });
    expect(bytes).toBeGreaterThan(100);
  });

  it("a buffered chat with tools parses the calls and drops a malformed one, counted", async () => {
    const provider = await providerFor(async (r) =>
      r.json(200, toolCallCompletion([
        { id: "call_1", type: "function", function: { name: "wallet_balances", arguments: "{\"chain\":\"solana\"}" } },
        { id: "call_2", type: "function", function: { name: "wallet_balances", arguments: "{\"chain\":" } },
        { id: "", type: "function", function: { name: "wallet_balances", arguments: "{}" } },
      ])),
    );
    const response = await provider.chatCompletion(MESSAGES, TOOLS, await configOf(provider));

    expect(response.toolCalls).toEqual([{ id: "call_1", name: "wallet_balances", arguments: { chain: "solana" } }]);
    expect(response.malformedToolCallCount).toBe(2);
    expect(response.usage).toMatchObject({ promptTokens: 20, completionTokens: 5 });
    expect(response.finishReason).toBe("tool_calls");
    expect(requireServer().requests[0]?.body).toMatchObject({ model: "local-model", tool_choice: "auto" });
    expect(requireServer().requests[0]?.authorization).toBe("Bearer sk-custom");
  });

  it("a streamed round through the engine consumer assembles text, usage and the finish reason", async () => {
    const provider = await providerFor(async (r) => {
      r.event(contentChunk("Hel"));
      r.event({ ...contentChunk(""), choices: [{ index: 0, delta: { reasoning_content: "thinking" }, finish_reason: null }] });
      r.event(contentChunk("lo"));
      r.event(finishChunk("stop"));
      r.event(usageChunk(12, 3));
      r.done();
    });
    const result = await runStreamingInference(provider, MESSAGES, [], await configOf(provider));

    expect(result.response.content).toBe("Hello");
    expect(result.response.reasoning).toBe("thinking");
    expect(result.response.finishReason).toBe("stop");
    expect(result.usageObserved).toBe(true);
    expect(result.response.usage).toMatchObject({ promptTokens: 12, completionTokens: 3 });
    expect(requireServer().requests).toHaveLength(1);
  });

  it("a streamed malformed tool call is dropped and counted before any dispatch", async () => {
    const provider = await providerFor(async (r) => {
      r.event(toolCallChunk({ index: 0, id: "call_1", name: "wallet_balances", args: "{\"chain\":" }));
      r.event(toolCallChunk({ index: 0, args: "\"solana\"}" }));
      r.event(toolCallChunk({ index: 1, id: "call_2", name: "wallet_balances", args: "{\"chain\":" }));
      r.event(finishChunk("tool_calls"));
      r.done();
    });
    const result = await runStreamingInference(provider, MESSAGES, TOOLS, await configOf(provider));

    expect(result.response.toolCalls).toEqual([{ id: "call_1", name: "wallet_balances", arguments: { chain: "solana" } }]);
    expect(result.response.malformedToolCallCount).toBe(1);
  });

  it("a stream that fails after the request was sent is not resent as a buffered call", async () => {
    // The endpoint ignores `stream: true` and answers (and bills) one JSON body.
    const provider = await providerFor(async (r) => r.json(200, completionBody("billed once")));
    await expect(runStreamingInference(provider, MESSAGES, [], await configOf(provider))).rejects.toThrow(
      /did not stream/,
    );
    expect(requireServer().requests).toHaveLength(1);
  });

  it("a simple structured call sends the schema format and returns the text", async () => {
    const provider = await providerFor(async (r) => r.json(200, completionBody("{\"a\":\"b\"}")));
    const result = await provider.chatCompletionSimple(
      MESSAGES,
      await configOf(provider),
      { type: "json_schema", jsonSchema: { name: "out", strict: true, schema: { type: "object" } } },
    );
    expect(result.content).toBe("{\"a\":\"b\"}");
    // Custom only knows `json_object`; the schema is downgraded, never dropped silently.
    expect(requireServer().requests[0]?.body).toMatchObject({ response_format: { type: "json_object" }, stream: false });
  });
});
