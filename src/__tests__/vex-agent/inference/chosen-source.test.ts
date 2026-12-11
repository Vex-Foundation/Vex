/**
 * A chat's chosen source (`chosen-source.ts`, VEX Cloud's per-chat key): which
 * provider a chat runs on when its pick names a saved key or Vex Inference,
 * when that is simply the default, when it is stale, and which keys stand
 * behind a chosen key (Cloud's order: the default first, then the rest, then
 * Vex Inference with Fallback on). Fake keys and recording factories; no
 * provider is ever called.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { buildChosenSourceProvider } from "@vex-agent/inference/chosen-source.js";
import { KeyFailoverProvider } from "@vex-agent/inference/key-failover.js";
import { buildChosenKeyMembers, type MemberFactories } from "@vex-agent/inference/own-key-members.js";
import { inferenceNoticeBus, type InferenceNoticeEvent } from "@vex-agent/inference/inference-notice-bus.js";
import { attachStatus } from "@vex-agent/inference/openrouter/errors.js";
import type { OwnModelKey, OwnModelKeys } from "@vex-agent/inference/own-keys.js";
import type { EnvConfig } from "@vex-agent/inference/config.js";
import type { InferenceConfig, InferenceProvider, StreamChunk } from "@vex-agent/inference/types.js";

function key(id: string, provider: OwnModelKey["provider"], over: Partial<OwnModelKey> = {}): OwnModelKey {
  return {
    id,
    provider,
    baseUrl: null,
    apiKey: `sk-test-${id}-000000000000000000`,
    model: `${provider}-model`,
    contextWindow: null,
    status: "verified",
    failureCode: null,
    checkedAt: "2026-12-10T10:00:00.000Z",
    ...over,
  };
}

const LIST: OwnModelKeys = {
  defaultId: "k-openai",
  fallbackToVexInference: true,
  fallbackModel: "anthropic/claude-sonnet-4.5",
  keys: [
    key("k-groq", "groq"),
    key("k-openai", "openai"),
    key("k-router", "openrouter"),
    key("k-unchecked", "deepseek", { status: "unchecked" }),
    key("k-failed", "mistral", { status: "failed", failureCode: "provider.auth_failed" }),
  ],
};

const BASE: EnvConfig = {
  agentProvider: "openai-compatible",
  contextLimit: 128_000,
  openrouterApiKey: null,
  vexCloudSessionToken: "vex-session-test",
  agentModel: "openai-model",
  openrouterEndpointTag: null,
  temperature: null,
  maxOutputTokens: 4096,
  streamBounds: { firstChunkTimeoutMs: 0, streamIdleTimeoutMs: 0, reasoningOnlyTimeoutMs: 0, inferenceRoundDeadlineMs: 0 },
  providerPreset: "openai",
  baseUrl: "https://api.openai.com/v1",
  openAICompatibleApiKey: "sk-test-k-openai-000000000000000000",
  modelContextWindow: null,
  nativeApiKey: null,
};

function config(provider: string, model: string): InferenceConfig {
  return {
    provider,
    model,
    contextLimit: 128_000,
    maxOutputTokens: 4096,
    inputPricePerM: 0,
    outputPricePerM: 0,
    priceCurrency: "USD",
    cachePricePerM: null,
    cacheWritePricePerM: null,
    reasoningPricePerM: null,
    supportsReasoningEffort: false,
  };
}

/** A provider double built from the env it was given: refuses with `refuse`, else answers. */
function fake(env: EnvConfig, refuse: number | null): InferenceProvider {
  const id = env.agentProvider ?? "openrouter";
  const model = env.agentModel ?? "none";
  return {
    id,
    displayName: `${id}:${model}`,
    loadConfig: async (options?: { readonly model?: string }) => config(id, options?.model ?? model),
    describeModel: async () => null,
    chatCompletion: async () => {
      throw new Error("not called");
    },
    chatCompletionSimple: async () => {
      throw new Error("not called");
    },
    chatCompletionStream: async function* (): AsyncGenerator<StreamChunk> {
      if (refuse !== null) throw attachStatus(new Error(`refused ${String(refuse)}`), refuse);
      yield { type: "content", text: `answered by ${model}` };
      yield { type: "done", finishReason: "stop" };
    },
    getBalance: async () => null,
    calculateCost: () => ({
      totalCost: 0,
      currency: "USD",
      breakdown: { promptCost: 0, completionCost: 0, cachedSavings: 0, reasoningCost: 0 },
    }),
  };
}

/** Factories that record every env they built; a model listed in `refusing` refuses with 401. */
function recording(refusing: ReadonlySet<string> = new Set()): { built: EnvConfig[]; factories: MemberFactories } {
  const built: EnvConfig[] = [];
  const make = async (env: EnvConfig): Promise<InferenceProvider> => {
    built.push(env);
    return fake(env, refusing.has(env.agentModel ?? "") ? 401 : null);
  };
  return { built, factories: { openrouter: make, openaiCompatible: make, native: make } };
}

let notices: InferenceNoticeEvent[] = [];
let unsubscribe: () => void = () => undefined;
beforeEach(() => {
  notices = [];
  unsubscribe = inferenceNoticeBus.subscribe((event) => notices.push(event));
});
afterEach(() => unsubscribe());

describe("which provider a chosen source runs on", () => {
  it("a saved key that is not the default runs on its own settings", async () => {
    const { built, factories } = recording();
    const out = await buildChosenSourceProvider({ kind: "key", keyId: "k-groq" }, "openai-compatible", "x", {
      base: BASE,
      list: LIST,
      factories,
    });
    expect(out.kind).toBe("chosen");
    expect(out.kind === "chosen" && out.name).toBe("Your Groq key");
    expect(built[0]).toMatchObject({
      agentProvider: "openai-compatible",
      providerPreset: "groq",
      agentModel: "groq-model",
      openAICompatibleApiKey: "sk-test-k-groq-000000000000000000",
    });
  });

  it("a saved Claude key runs on the direct adapter with its own key and window", async () => {
    const { built, factories } = recording();
    const list: OwnModelKeys = { ...LIST, keys: [...LIST.keys, key("k-claude", "anthropic", { contextWindow: 300_000 })] };
    const out = await buildChosenSourceProvider({ kind: "key", keyId: "k-claude" }, "openai-compatible", "x", {
      base: BASE,
      list,
      factories,
    });
    expect(out.kind === "chosen" && out.name).toBe("Your Anthropic key");
    expect(built[0]).toMatchObject({
      agentProvider: "anthropic",
      agentModel: "anthropic-model",
      nativeApiKey: "sk-test-k-claude-000000000000000000",
      openAICompatibleApiKey: null,
      baseUrl: null,
      modelContextWindow: 300_000,
    });
  });

  it("the default key, while chats run on own keys, is the default", async () => {
    const { built, factories } = recording();
    const out = await buildChosenSourceProvider({ kind: "key", keyId: "k-openai" }, "openai-compatible", "x", {
      base: BASE,
      list: LIST,
      factories,
    });
    expect(out).toEqual({ kind: "default" });
    expect(built).toEqual([]);
  });

  it("the default key, while chats run on Vex Inference, is a choice of its own", async () => {
    const { factories } = recording();
    const out = await buildChosenSourceProvider({ kind: "key", keyId: "k-openai" }, "vexcloud", "x", {
      base: { ...BASE, agentProvider: "vexcloud" },
      list: LIST,
      factories,
    });
    expect(out.kind).toBe("chosen");
  });

  it("a removed key, or one not verified, is stale and builds nothing", async () => {
    const { built, factories } = recording();
    const inputs = { base: BASE, list: LIST, factories };
    expect(await buildChosenSourceProvider({ kind: "key", keyId: "k-gone" }, "openai-compatible", "x", inputs)).toEqual({
      kind: "stale",
      reason: "key_removed",
      name: null,
    });
    expect(
      await buildChosenSourceProvider({ kind: "key", keyId: "k-unchecked" }, "openai-compatible", "x", inputs),
    ).toEqual({ kind: "stale", reason: "key_unverified", name: "Your DeepSeek key" });
    expect(await buildChosenSourceProvider({ kind: "key", keyId: "k-failed" }, "openai-compatible", "x", inputs)).toEqual(
      { kind: "stale", reason: "key_unverified", name: "Your Mistral key" },
    );
    expect(built).toEqual([]);
  });

  it("Vex Inference is the default while chats run there, needs a sign-in, and runs the picked model", async () => {
    const { built, factories } = recording();
    expect(
      await buildChosenSourceProvider({ kind: "vex" }, "vexcloud", "openai/gpt-5", { base: BASE, list: LIST, factories }),
    ).toEqual({ kind: "default" });
    expect(
      await buildChosenSourceProvider({ kind: "vex" }, "openai-compatible", "openai/gpt-5", {
        base: { ...BASE, vexCloudSessionToken: null },
        list: LIST,
        factories,
      }),
    ).toEqual({ kind: "stale", reason: "signed_out", name: "Vex Inference" });
    const out = await buildChosenSourceProvider({ kind: "vex" }, "openai-compatible", "openai/gpt-5", {
      base: BASE,
      list: LIST,
      factories,
    });
    expect(out.kind === "chosen" && out.name).toBe("Vex Inference");
    // Vex Inference runs alone: Fallback moves a key to it, never the other way.
    expect(out.kind === "chosen" && out.provider instanceof KeyFailoverProvider).toBe(false);
    expect(built).toEqual([expect.objectContaining({ agentProvider: "vexcloud", agentModel: "openai/gpt-5" })]);
  });
});

describe("the keys behind a chosen key", () => {
  it("the default first, then the other verified keys in list order, then Vex Inference with Fallback on", async () => {
    const { factories } = recording();
    const members = await buildChosenKeyMembers(BASE, LIST, key("k-groq", "groq"), factories);
    expect(members.map((m) => m.label)).toEqual(["Your OpenAI key", "Your OpenRouter key", "Vex Inference"]);
  });

  it("never the chosen key's own account again, never an unverified key, and no Vex Inference with Fallback off", async () => {
    const { factories } = recording();
    const twin = key("k-groq-2", "groq", { apiKey: "sk-test-k-groq-000000000000000000", model: "other" });
    const list: OwnModelKeys = { ...LIST, fallbackToVexInference: false, keys: [...LIST.keys, twin] };
    const members = await buildChosenKeyMembers(BASE, list, key("k-groq", "groq"), factories);
    expect(members.map((m) => m.label)).toEqual(["Your OpenAI key", "Your OpenRouter key"]);
  });

  it("a refusal that charged nothing moves the turn to the default key, and the notice names the chat's key", async () => {
    const { factories } = recording(new Set(["groq-model"]));
    const out = await buildChosenSourceProvider({ kind: "key", keyId: "k-groq" }, "openai-compatible", "x", {
      base: BASE,
      list: { ...LIST, fallbackToVexInference: false },
      factories,
    });
    if (out.kind !== "chosen") throw new Error("expected a chosen provider");
    const cfg = await out.provider.loadConfig();
    if (cfg === null) throw new Error("expected a config");
    let text = "";
    for await (const chunk of out.provider.chatCompletionStream([], [], cfg, undefined, {
      sessionId: "session-1",
      missionRunId: null,
    })) {
      if (chunk.type === "content") text += chunk.text ?? "";
    }
    expect(text).toBe("answered by openai-model");
    expect(notices).toEqual([
      expect.objectContaining({
        kind: "own_key_fallback",
        model: "groq-model",
        servedProviderName: "Your OpenAI key",
        servedModel: "openai-model",
        reason: "key_refused",
        fromChosenKey: true,
      }),
    ]);
  });

  it("a mission call on a chosen key never moves", async () => {
    const { factories } = recording(new Set(["groq-model"]));
    const out = await buildChosenSourceProvider({ kind: "key", keyId: "k-groq" }, "openai-compatible", "x", {
      base: BASE,
      list: LIST,
      factories,
    });
    if (out.kind !== "chosen") throw new Error("expected a chosen provider");
    const cfg = await out.provider.loadConfig();
    if (cfg === null) throw new Error("expected a config");
    const run = async (): Promise<void> => {
      for await (const _chunk of out.provider.chatCompletionStream([], [], cfg, undefined, {
        sessionId: "session-1",
        missionRunId: "run-1",
      })) {
        // drain
      }
    };
    await expect(run()).rejects.toThrow(/refused 401/);
    expect(notices).toEqual([]);
  });
});
