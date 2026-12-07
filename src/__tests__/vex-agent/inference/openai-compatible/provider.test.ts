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
import { lookupModel } from "@vex-agent/inference/model-data/lookup.js";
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

describe("OpenAICompatibleProvider: window and price from the snapshot", () => {
  function groqProvider(model: string, window?: string): OpenAICompatibleProvider {
    vi.stubEnv("AGENT_PROVIDER", "openai-compatible");
    vi.stubEnv("AGENT_PROVIDER_PRESET", "groq");
    vi.stubEnv("GROQ_API_KEY", "gsk-test");
    vi.stubEnv("AGENT_MODEL", model);
    vi.stubEnv("AGENT_CONTEXT_LIMIT", "2000000");
    if (window !== undefined) vi.stubEnv("AGENT_MODEL_CONTEXT_WINDOW", window);
    return new OpenAICompatibleProvider(loadEnvConfig());
  }

  it("a known model takes its window and price from the snapshot, and its cost is a number", async () => {
    const known = lookupModel("groq", "llama-3.3-70b-versatile");
    if (known === null || known.price === null || known.contextWindow === null) throw new Error("fixture model missing from snapshot");
    const provider = groqProvider("llama-3.3-70b-versatile", "4096");
    const config = await configOf(provider);

    expect(config.contextLimit).toBe(known.contextWindow);
    expect(config.inputPricePerM).toBe(known.price.inputPerM);
    expect(config.outputPricePerM).toBe(known.price.outputPerM);
    expect(await provider.describeModel("llama-3.3-70b-versatile")).toMatchObject({
      contextWindow: known.contextWindow,
      price: known.price,
      supportsTools: known.supportsTools,
    });

    const cost = provider.calculateCost({ promptTokens: 1_000_000, completionTokens: 1_000_000, totalTokens: 2_000_000 }, config);
    expect(cost.totalCost).toBeCloseTo(known.price.inputPerM + known.price.outputPerM);
  });

  it("an unknown model uses the user-given window and is unpriced", async () => {
    const provider = groqProvider("brand-new-model", "65536");
    const config = await configOf(provider);

    expect(config.contextLimit).toBe(65_536);
    expect(await provider.describeModel("brand-new-model")).toMatchObject({ contextWindow: 65_536, price: null, supportsTools: null });
    expect(provider.calculateCost({ promptTokens: 1000, completionTokens: 10, totalTokens: 1010 }, config).totalCost).toBeNull();
  });

  it("an unknown model with no user-given window keeps the operator's limit, and is still unpriced", async () => {
    const provider = groqProvider("brand-new-model");
    const config = await configOf(provider);
    expect(config.contextLimit).toBe(2_000_000);
    expect(provider.calculateCost({ promptTokens: 1, completionTokens: 1, totalTokens: 2 }, config).totalCost).toBeNull();
  });

  it("never prices from the config: zero placeholders on a known-unpriced config stay unknown", async () => {
    const provider = groqProvider("brand-new-model");
    const config = { ...(await configOf(provider)), inputPricePerM: 3, outputPricePerM: 15 };
    expect(provider.calculateCost({ promptTokens: 1000, completionTokens: 10, totalTokens: 1010 }, config).totalCost).toBeNull();
  });
});
