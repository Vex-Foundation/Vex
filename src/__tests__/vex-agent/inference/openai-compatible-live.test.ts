/**
 * LIVE: the OpenAI-compatible provider against a REAL endpoint. Skipped unless
 * `VEX_OPENAI_COMPAT_LIVE=1`: hosted presets spend real credit, so it never
 * runs in CI or in the default suite.
 *
 * Run once per preset (the owner supplies the key and the model):
 *
 *   AGENT_PROVIDER=openai-compatible AGENT_PROVIDER_PRESET=openai \
 *     OPENAI_API_KEY=... AGENT_MODEL=gpt-5-mini pnpm test:openai-compat:live
 *   AGENT_PROVIDER=openai-compatible AGENT_PROVIDER_PRESET=deepseek \
 *     DEEPSEEK_API_KEY=... AGENT_MODEL=deepseek-chat pnpm test:openai-compat:live
 *   AGENT_PROVIDER=openai-compatible AGENT_PROVIDER_PRESET=groq \
 *     GROQ_API_KEY=... AGENT_MODEL=llama-3.3-70b-versatile pnpm test:openai-compat:live
 *   AGENT_PROVIDER=openai-compatible AGENT_PROVIDER_PRESET=ollama \
 *     AGENT_MODEL=qwen3:8b AGENT_MODEL_CONTEXT_WINDOW=32768 pnpm test:openai-compat:live
 *
 * (Ollama: `ollama serve` on localhost:11434 with the model pulled; no key.)
 * A model the bundled table does not know needs `AGENT_MODEL_CONTEXT_WINDOW`.
 *
 * What it proves, through the provider contract only:
 *  1. a buffered completion with one tool returns a parsed tool call whose
 *     arguments are an object, and usage that counts tokens;
 *  2. structured output: a JSON-schema response format comes back as JSON
 *     the schema's required keys are in (presets that accept only
 *     `json_object` are downgraded by the provider; the check is the same);
 *  3. streaming: text deltas arrive, a tool call assembles from its deltas,
 *     and the stream ends with usage and `done`;
 *  4. cost: a table-priced model gives a number, an unpriced one `null`,
 *     never 0 for a priced call that used tokens.
 *
 * Each case makes ONE request and sets no retry: a failed paid call is
 * reported, never resent. The key is never printed.
 */

import { beforeAll, describe, expect, it } from "vitest";

import { loadEnvConfig } from "@vex-agent/inference/config.js";
import { OpenAICompatibleProvider } from "@vex-agent/inference/openai-compatible/provider.js";
import type {
  InferenceConfig,
  ProviderMessage,
  StreamChunk,
  ToolDefinition,
} from "@vex-agent/inference/types.js";

const LIVE = process.env.VEX_OPENAI_COMPAT_LIVE === "1";

/** Local models can be slow on a cold load; a stuck call still fails. */
const LIVE_TIMEOUT_MS = 180_000;

function log(line: string): void {
  process.stderr.write(`[openai-compat-live] ${line}\n`);
}

const WEATHER_TOOL: ToolDefinition = {
  type: "function",
  function: {
    name: "get_weather",
    description: "Get the current weather for a city.",
    parameters: {
      type: "object",
      properties: { city: { type: "string", description: "The city name, e.g. Paris" } },
      required: ["city"],
      additionalProperties: false,
    },
  },
};

const TOOL_PROMPT: ProviderMessage[] = [
  { role: "system", content: "You are a test harness. When asked about weather, always call the get_weather tool." },
  { role: "user", content: "What is the weather in Paris right now? Use the tool." },
];

describe.skipIf(!LIVE)("OpenAI-compatible provider, live", { retry: 0 }, () => {
  let provider: OpenAICompatibleProvider;
  let config: InferenceConfig;
  /** Whether the bundled table prices this model. */
  let priced = false;

  beforeAll(async () => {
    const env = loadEnvConfig();
    if (env.agentProvider !== "openai-compatible") {
      throw new Error(
        "VEX_OPENAI_COMPAT_LIVE=1 needs AGENT_PROVIDER=openai-compatible, AGENT_PROVIDER_PRESET, the preset's key and AGENT_MODEL",
      );
    }
    provider = new OpenAICompatibleProvider(env);
    const loaded = await provider.loadConfig();
    if (loaded === null) throw new Error("the provider gave no config for AGENT_MODEL");
    config = loaded;
    const info = await provider.describeModel(config.model);
    priced = info?.price != null;
    log(
      `${provider.displayName} ${config.model}: window=${info?.contextWindow ?? "unknown"} ` +
        `price=${info?.price == null ? "unpriced" : `${info.price.inputPerM}/${info.price.outputPerM} per 1M`} ` +
        `tools=${info?.supportsTools ?? "unknown"} contextLimit=${config.contextLimit}`,
    );
  });

  it("calls a tool in a buffered completion", { timeout: LIVE_TIMEOUT_MS }, async () => {
    const response = await provider.chatCompletion(TOOL_PROMPT, [WEATHER_TOOL], config);
    log(`tool: finish=${response.finishReason ?? "?"} calls=${response.toolCalls?.length ?? 0}`);
    expect(response.toolCalls).not.toBeNull();
    const call = response.toolCalls?.[0];
    expect(call?.name).toBe("get_weather");
    expect(typeof call?.id).toBe("string");
    expect(typeof call?.arguments).toBe("object");
    expect(String(call?.arguments.city ?? "").toLowerCase()).toContain("paris");
    expect(response.usage.promptTokens).toBeGreaterThan(0);

    const cost = provider.calculateCost(response.usage, config);
    log(`tool: cost=${cost.totalCost ?? "unpriced"}`);
    if (priced) {
      expect(cost.totalCost).toBeGreaterThan(0);
    } else {
      expect(cost.totalCost).toBeNull();
    }
  });

  it("returns structured output that parses and has the required keys", { timeout: LIVE_TIMEOUT_MS }, async () => {
    const { content } = await provider.chatCompletionSimple(
      [
        { role: "system", content: "Reply with JSON only." },
        { role: "user", content: 'Give the capital of France as {"country": ..., "capital": ...}.' },
      ],
      config,
      {
        type: "json_schema",
        jsonSchema: {
          name: "capital",
          strict: true,
          schema: {
            type: "object",
            properties: { country: { type: "string" }, capital: { type: "string" } },
            required: ["country", "capital"],
            additionalProperties: false,
          },
        },
      },
    );
    log(`structured: ${content.length} chars`);
    const parsed = JSON.parse(content) as Record<string, unknown>;
    expect(typeof parsed.country).toBe("string");
    expect(String(parsed.capital).toLowerCase()).toContain("paris");
  });

  it("streams text, assembles a tool call, and ends with usage", { timeout: LIVE_TIMEOUT_MS }, async () => {
    const chunks: StreamChunk[] = [];
    for await (const chunk of provider.chatCompletionStream(TOOL_PROMPT, [WEATHER_TOOL], config)) {
      chunks.push(chunk);
    }
    const errors = chunks.filter((chunk) => chunk.type === "error");
    expect(errors).toEqual([]);
    const deltas = chunks.filter((chunk) => chunk.type === "tool_call_delta");
    const name = deltas.map((chunk) => chunk.toolCallName ?? "").join("");
    const args = deltas.map((chunk) => chunk.toolCallArgsDelta ?? "").join("");
    log(`stream: ${chunks.length} chunks, ${deltas.length} tool deltas`);
    expect(name).toContain("get_weather");
    expect(String((JSON.parse(args) as Record<string, unknown>).city).toLowerCase()).toContain("paris");
    expect(chunks.some((chunk) => chunk.type === "usage" && chunk.usage !== undefined)).toBe(true);
    expect(chunks.at(-1)?.type).toBe("done");
  });

  it("streams plain text when no tool is offered", { timeout: LIVE_TIMEOUT_MS }, async () => {
    let text = "";
    for await (const chunk of provider.chatCompletionStream(
      [{ role: "user", content: "Say the word ready and nothing else." }],
      [],
      config,
    )) {
      if (chunk.type === "error") throw new Error(`stream error: ${chunk.errorMessage ?? "unknown"}`);
      if (chunk.type === "content") text += chunk.text ?? "";
    }
    expect(text.toLowerCase()).toContain("ready");
  });
});
