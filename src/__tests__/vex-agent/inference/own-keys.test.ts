/**
 * The own-keys list (`OWN_MODEL_KEYS`): read tolerantly, written back
 * unchanged, the default resolved, and only verified non-default keys offered
 * as backups. Fake keys only.
 */

import { describe, expect, it } from "vitest";

import {
  EMPTY_OWN_MODEL_KEYS,
  backupKeys,
  ownModelKeysFromEnv,
  parseOwnModelKeys,
  serializeOwnModelKeys,
  type OwnModelKeys,
} from "@vex-agent/inference/own-keys.js";
import { buildFailoverMembers, envConfigForKey, type MemberFactories } from "@vex-agent/inference/own-key-members.js";
import type { EnvConfig } from "@vex-agent/inference/config.js";
import type { InferenceProvider } from "@vex-agent/inference/types.js";

const LIST: OwnModelKeys = {
  defaultId: "k-openai",
  fallbackToVexInference: true,
  fallbackModel: "anthropic/claude-sonnet-4.5",
  keys: [
    {
      id: "k-openai",
      provider: "openai",
      baseUrl: null,
      apiKey: "sk-test-openai-0000000000000000",
      model: "gpt-5",
      contextWindow: null,
      status: "verified",
      failureCode: null,
      checkedAt: "2026-12-10T10:00:00.000Z",
    },
    {
      id: "k-router",
      provider: "openrouter",
      baseUrl: null,
      apiKey: "sk-or-v1-test-0000000000000000",
      model: "anthropic/claude-sonnet-4.5",
      contextWindow: null,
      status: "verified",
      failureCode: null,
      checkedAt: "2026-12-10T10:01:00.000Z",
    },
    {
      id: "k-custom",
      provider: "custom",
      baseUrl: "https://llm.example.com/v1",
      apiKey: null,
      model: "my-model",
      contextWindow: 32768,
      status: "failed",
      failureCode: "provider.auth_failed",
      checkedAt: "2026-12-10T10:02:00.000Z",
    },
  ],
};

describe("the own-keys list", () => {
  it("round-trips through its stored text", () => {
    expect(parseOwnModelKeys(serializeOwnModelKeys(LIST))).toEqual(LIST);
  });

  it("reads nothing as no keys, and never throws on bad text", () => {
    expect(parseOwnModelKeys(null)).toEqual(EMPTY_OWN_MODEL_KEYS);
    expect(parseOwnModelKeys("")).toEqual(EMPTY_OWN_MODEL_KEYS);
    expect(parseOwnModelKeys("{not json")).toEqual(EMPTY_OWN_MODEL_KEYS);
    expect(parseOwnModelKeys(JSON.stringify({ v: 2, keys: [] }))).toEqual(EMPTY_OWN_MODEL_KEYS);
    expect(parseOwnModelKeys(JSON.stringify([1, 2]))).toEqual(EMPTY_OWN_MODEL_KEYS);
  });

  it("drops an entry it cannot use and keeps the rest", () => {
    const text = JSON.stringify({
      v: 1,
      defaultId: "good",
      keys: [
        { id: "no-key", provider: "openai", apiKey: null, model: "gpt-5", status: "verified" },
        { id: "bad-provider", provider: "cohere", apiKey: "x", model: "m", status: "verified" },
        { id: "plain-http", provider: "custom", baseUrl: "http://llm.example.com/v1", apiKey: null, model: "m" },
        { id: "good", provider: "ollama", apiKey: null, model: "qwen3:8b", status: "verified" },
        { id: "good", provider: "ollama", apiKey: null, model: "duplicate", status: "verified" },
      ],
    });
    const list = parseOwnModelKeys(text);
    expect(list.keys.map((key) => key.id)).toEqual(["good"]);
    expect(list.keys[0]?.model).toBe("qwen3:8b");
    expect(list.defaultId).toBe("good");
  });

  it("falls the default to the first verified key when the named one is gone", () => {
    const text = serializeOwnModelKeys({ ...LIST, defaultId: "gone" });
    expect(parseOwnModelKeys(text).defaultId).toBe("k-openai");
  });

  it("reads an unknown status as unchecked and keeps a failure code only on a failed key", () => {
    const text = JSON.stringify({
      v: 1,
      keys: [{ id: "a", provider: "groq", apiKey: "gsk-test", model: "m", status: "weird", failureCode: "x" }],
    });
    const [key] = parseOwnModelKeys(text).keys;
    expect(key?.status).toBe("unchecked");
    expect(key?.failureCode).toBeNull();
  });

  it("offers only verified keys other than the default as backups, in list order", () => {
    expect(backupKeys(LIST).map((key) => key.id)).toEqual(["k-router"]);
    expect(backupKeys({ ...LIST, defaultId: "k-router" }).map((key) => key.id)).toEqual(["k-openai"]);
  });

  it("reads the list the vault mirrored into the environment", () => {
    const env = { OWN_MODEL_KEYS: serializeOwnModelKeys(LIST) };
    expect(ownModelKeysFromEnv(env).keys).toHaveLength(3);
    expect(ownModelKeysFromEnv({})).toEqual(EMPTY_OWN_MODEL_KEYS);
  });
});

describe("the members behind the default", () => {
  const BASE: EnvConfig = {
    agentProvider: "openai-compatible",
    contextLimit: 128_000,
    openrouterApiKey: null,
    vexCloudSessionToken: "vex-session-test",
    agentModel: "gpt-5",
    openrouterEndpointTag: null,
    temperature: null,
    maxOutputTokens: 4096,
    streamBounds: { firstChunkTimeoutMs: 0, streamIdleTimeoutMs: 0, reasoningOnlyTimeoutMs: 0, inferenceRoundDeadlineMs: 0 },
    providerPreset: "openai",
    baseUrl: "https://api.openai.com/v1",
    openAICompatibleApiKey: "sk-test-openai-0000000000000000",
    modelContextWindow: null,
    nativeApiKey: null,
  };

  function recordingFactories(): { built: EnvConfig[]; factories: MemberFactories } {
    const built: EnvConfig[] = [];
    const make = async (env: EnvConfig): Promise<InferenceProvider> => {
      built.push(env);
      return {
        id: env.agentProvider ?? "openrouter",
        displayName: "fake",
        loadConfig: async () => null,
        describeModel: async () => null,
        chatCompletion: async () => {
          throw new Error("not called");
        },
        chatCompletionSimple: async () => {
          throw new Error("not called");
        },
        chatCompletionStream: async function* () {
          yield* [];
        },
        getBalance: async () => null,
        calculateCost: () => ({
          totalCost: 0,
          currency: "USD",
          breakdown: { promptCost: 0, completionCost: 0, cachedSavings: 0, reasoningCost: 0 },
        }),
      };
    };
    return { built, factories: { openrouter: make, openaiCompatible: make, native: make } };
  }

  it("builds each verified backup from its own settings, then Vex Inference when Fallback is on", async () => {
    const { built, factories } = recordingFactories();
    const members = await buildFailoverMembers(BASE, LIST, "openai-compatible", factories);
    expect(members.map((m) => m.label)).toEqual(["Your OpenRouter key", "Vex Inference"]);
    expect(built[0]).toMatchObject({
      agentProvider: "openrouter",
      agentModel: "anthropic/claude-sonnet-4.5",
      openrouterApiKey: "sk-or-v1-test-0000000000000000",
      openrouterEndpointTag: null,
      providerPreset: null,
    });
    expect(built[1]).toMatchObject({ agentProvider: "vexcloud", agentModel: "anthropic/claude-sonnet-4.5" });
  });

  it("adds no Vex Inference member without a stored session, or with Fallback off", async () => {
    const noSession = recordingFactories();
    const a = await buildFailoverMembers({ ...BASE, vexCloudSessionToken: null }, LIST, "openai-compatible", noSession.factories);
    expect(a.map((m) => m.label)).toEqual(["Your OpenRouter key"]);
    const off = recordingFactories();
    const b = await buildFailoverMembers(BASE, { ...LIST, fallbackToVexInference: false }, "openai-compatible", off.factories);
    expect(b.map((m) => m.label)).toEqual(["Your OpenRouter key"]);
  });

  it("puts nothing behind Vex Inference itself", async () => {
    const { factories } = recordingFactories();
    expect(await buildFailoverMembers(BASE, LIST, "vexcloud", factories)).toEqual([]);
  });

  it("never lists the default's own key again", async () => {
    const { factories } = recordingFactories();
    const sameKey: OwnModelKeys = { ...LIST, defaultId: "k-router", fallbackToVexInference: false };
    expect((await buildFailoverMembers(BASE, sameKey, "openai-compatible", factories)).map((m) => m.label)).toEqual([]);
  });

  it("gives a Custom key its own checked address and window", () => {
    const custom = {
      id: "c",
      provider: "custom" as const,
      baseUrl: "https://llm.example.com/v1",
      apiKey: null,
      model: "my-model",
      contextWindow: 32768,
      status: "verified" as const,
      failureCode: null,
      checkedAt: null,
    };
    expect(envConfigForKey(BASE, custom)).toMatchObject({
      agentProvider: "openai-compatible",
      providerPreset: "custom",
      baseUrl: "https://llm.example.com/v1",
      openAICompatibleApiKey: null,
      modelContextWindow: 32768,
    });
  });

  // Fake key shapes, built at run time.
  const CLAUDE_KEY = `sk-ant-api03-${"0".repeat(40)}`;
  const GEMINI_KEY = `AIza${"0".repeat(35)}`;

  const NATIVE_LIST: OwnModelKeys = {
    defaultId: "k-openai",
    fallbackToVexInference: false,
    fallbackModel: null,
    keys: [
      {
        id: "k-openai",
        provider: "openai",
        baseUrl: null,
        apiKey: "sk-test-openai-0000000000000000",
        model: "gpt-5",
        contextWindow: null,
        status: "verified",
        failureCode: null,
        checkedAt: null,
      },
      {
        id: "k-claude",
        provider: "anthropic",
        baseUrl: null,
        apiKey: CLAUDE_KEY,
        model: "claude-sonnet-5-5",
        contextWindow: 1_000_000,
        status: "verified",
        failureCode: null,
        checkedAt: null,
      },
      {
        id: "k-gemini",
        provider: "gemini",
        baseUrl: null,
        apiKey: GEMINI_KEY,
        model: "gemini-2.5-pro",
        contextWindow: null,
        status: "verified",
        failureCode: null,
        checkedAt: null,
      },
    ],
  };

  it("builds Anthropic and Gemini backups as their direct adapters, with their own key", async () => {
    const { built, factories } = recordingFactories();
    const members = await buildFailoverMembers(BASE, NATIVE_LIST, "openai-compatible", factories);
    expect(members.map((m) => m.label)).toEqual(["Your Anthropic key", "Your Google Gemini key"]);
    expect(built[0]).toMatchObject({
      agentProvider: "anthropic",
      agentModel: "claude-sonnet-5-5",
      nativeApiKey: CLAUDE_KEY,
      modelContextWindow: 1_000_000,
      providerPreset: null,
      openAICompatibleApiKey: null,
    });
    expect(built[1]).toMatchObject({ agentProvider: "gemini", agentModel: "gemini-2.5-pro", nativeApiKey: GEMINI_KEY });
  });

  it("never lists a direct-adapter default's own key again", async () => {
    const { factories } = recordingFactories();
    const base: EnvConfig = { ...BASE, agentProvider: "anthropic", agentModel: "claude-sonnet-5-5", nativeApiKey: CLAUDE_KEY };
    const members = await buildFailoverMembers(base, { ...NATIVE_LIST, defaultId: "k-claude" }, "anthropic", factories);
    expect(members.map((m) => m.label)).toEqual(["Your OpenAI key", "Your Google Gemini key"]);
  });

  it("parses Anthropic and Gemini entries, and drops one with no key", () => {
    const parsed = parseOwnModelKeys(serializeOwnModelKeys(NATIVE_LIST));
    expect(parsed).toEqual(NATIVE_LIST);
    const keyless = JSON.stringify({
      v: 1,
      keys: [{ id: "a", provider: "anthropic", apiKey: null, model: "claude-sonnet-5-5", status: "verified" }],
    });
    expect(parseOwnModelKeys(keyless).keys).toEqual([]);
  });
});
