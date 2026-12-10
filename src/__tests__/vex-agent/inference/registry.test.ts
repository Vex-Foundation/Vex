import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

const constructed = vi.hoisted(() => ({ count: 0, failNext: null as Error | null }));

vi.mock("../../../vex-agent/inference/openrouter.js", () => ({
  OpenRouterProvider: class {
    readonly id = process.env.AGENT_PROVIDER === "vexcloud" ? "vexcloud" : "openrouter";
    readonly displayName = "OpenRouter";
    readonly model = process.env.AGENT_MODEL;
    constructor() {
      if (constructed.failNext !== null) {
        const err = constructed.failNext;
        constructed.failNext = null;
        throw err;
      }
      constructed.count += 1;
    }
  },
}));

const {
  createProviderFromEnv,
  resolveProvider,
  getActiveProvider,
  resetProvider,
  resolveSourceProvider,
  switchProvider,
} = await import("../../../vex-agent/inference/registry.js");

describe("registry", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    resetProvider();
    for (const key of Object.keys(process.env)) {
      if (key.startsWith("AGENT_") || key.startsWith("OPENROUTER_")) {
        delete process.env[key];
      }
    }
  });

  afterEach(() => {
    resetProvider();
    process.env = { ...originalEnv };
  });

  it("getActiveProvider returns null before resolveProvider", () => {
    expect(getActiveProvider()).toBeNull();
  });

  it("returns null when no provider configured", async () => {
    const provider = await resolveProvider();
    expect(provider).toBeNull();
  });

  it("caches provider after first resolve", async () => {
    const first = await resolveProvider();
    const second = await resolveProvider();
    expect(first).toBe(second);
  });

  it("resetProvider clears cache", async () => {
    await resolveProvider();
    resetProvider();
    expect(getActiveProvider()).toBeNull();
  });

  it("rejects invalid AGENT_PROVIDER early", async () => {
    process.env.AGENT_PROVIDER = "invalid-provider";
    await expect(resolveProvider()).rejects.toThrow("AGENT_PROVIDER");
  });

  it("switchProvider sets AGENT_PROVIDER and replaces cached instance", async () => {
    process.env.OPENROUTER_API_KEY = "sk-or-test";
    process.env.AGENT_MODEL = "openai/gpt-4o";
    const first = await resolveProvider();
    expect(first).not.toBeNull();
    expect(first!.id).toBe("openrouter");

    const switched = await switchProvider("openrouter");
    expect(switched).not.toBeNull();
    expect(switched!.id).toBe("openrouter");
    expect(switched).not.toBe(first);
    expect(process.env.AGENT_PROVIDER).toBe("openrouter");
    expect(getActiveProvider()).toBe(switched);
  });
});

describe("createProviderFromEnv: fresh per call, for background work", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    resetProvider();
    constructed.count = 0;
    constructed.failNext = null;
    for (const key of Object.keys(process.env)) {
      if (key.startsWith("AGENT_") || key.startsWith("OPENROUTER_")) {
        delete process.env[key];
      }
    }
  });

  afterEach(() => {
    resetProvider();
    process.env = { ...originalEnv };
  });

  it("builds a new provider on every call, never the cached one", async () => {
    process.env.OPENROUTER_API_KEY = "sk-or-test";
    process.env.AGENT_MODEL = "openai/gpt-4o";
    const cached = await resolveProvider();

    const first = await createProviderFromEnv();
    const second = await createProviderFromEnv();

    expect(first).not.toBe(second);
    expect(first).not.toBe(cached);
    expect(getActiveProvider()).toBe(cached);
  });

  it("re-reads the environment on each call", async () => {
    process.env.AGENT_MODEL = "openai/gpt-4o";
    const before = await createProviderFromEnv();
    process.env.AGENT_MODEL = "anthropic/claude-sonnet-4";
    process.env.AGENT_PROVIDER = "vexcloud";
    const after = await createProviderFromEnv();

    expect(Reflect.get(before, "model")).toBe("openai/gpt-4o");
    expect(before.id).toBe("openrouter");
    expect(Reflect.get(after, "model")).toBe("anthropic/claude-sonnet-4");
    expect(after.id).toBe("vexcloud");
  });

  it("defaults to OpenRouter when AGENT_PROVIDER is unset", async () => {
    const provider = await createProviderFromEnv();
    expect(provider.id).toBe("openrouter");
    expect(constructed.count).toBe(1);
  });

  it("throws the provider's own error instead of returning nothing", async () => {
    constructed.failNext = new Error("OPENROUTER_API_KEY is required");
    await expect(createProviderFromEnv()).rejects.toThrow("OPENROUTER_API_KEY is required");
  });

  it("rejects an invalid AGENT_PROVIDER", async () => {
    process.env.AGENT_PROVIDER = "invalid-provider";
    await expect(createProviderFromEnv()).rejects.toThrow("AGENT_PROVIDER");
  });

  it("does not disturb the registry singleton", async () => {
    await createProviderFromEnv();
    expect(getActiveProvider()).toBeNull();
  });
});

describe("registry: the OpenAI-compatible provider", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    resetProvider();
    for (const key of Object.keys(process.env)) {
      if (key.startsWith("AGENT_") || key.startsWith("OPENROUTER_") || key.endsWith("_API_KEY")) {
        delete process.env[key];
      }
    }
  });

  afterEach(() => {
    resetProvider();
    process.env = { ...originalEnv };
  });

  it("resolves AGENT_PROVIDER=openai-compatible to its own provider, named by the preset", async () => {
    process.env.AGENT_PROVIDER = "openai-compatible";
    process.env.AGENT_PROVIDER_PRESET = "groq";
    process.env.GROQ_API_KEY = "gsk-test";
    process.env.AGENT_MODEL = "llama-3.3-70b-versatile";

    const openRouterBuilds = constructed.count;
    const provider = await resolveProvider();
    expect(provider?.id).toBe("openai-compatible");
    expect(provider?.displayName).toBe("Groq");
    expect(provider?.sessionRouting).toBeUndefined();
    expect(constructed.count).toBe(openRouterBuilds);

    const fresh = await createProviderFromEnv();
    expect(fresh.id).toBe("openai-compatible");
    expect(fresh).not.toBe(provider);
  });

  it("does not resolve a hosted preset without its own key, and never borrows another", async () => {
    process.env.AGENT_PROVIDER = "openai-compatible";
    process.env.AGENT_PROVIDER_PRESET = "groq";
    process.env.OPENAI_API_KEY = "sk-other-vendor";
    process.env.OPENROUTER_API_KEY = "sk-or-test";
    process.env.AGENT_MODEL = "m";

    expect(await resolveProvider()).toBeNull();
    await expect(createProviderFromEnv()).rejects.toThrow("GROQ_API_KEY is required for Groq");
  });

  it("resolves a keyless local preset", async () => {
    process.env.AGENT_PROVIDER = "openai-compatible";
    process.env.AGENT_PROVIDER_PRESET = "ollama";
    process.env.AGENT_MODEL = "qwen3:8b";
    expect((await resolveProvider())?.displayName).toBe("Ollama");
  });
});

describe("registry: a chat's chosen key", () => {
  const originalEnv = { ...process.env };
  const LIST = JSON.stringify({
    v: 1,
    defaultId: "k-router",
    fallbackToVexInference: false,
    fallbackModel: null,
    keys: [
      { id: "k-router", provider: "openrouter", apiKey: "sk-or-test-0000000000", model: "openai/gpt-5", status: "verified" },
      { id: "k-groq", provider: "groq", apiKey: "gsk-test-0000000000", model: "llama-3.3-70b-versatile", status: "verified" },
    ],
  });

  beforeEach(() => {
    resetProvider();
    process.env.AGENT_PROVIDER = "openrouter";
    process.env.AGENT_MODEL = "openai/gpt-5";
    process.env.OPENROUTER_API_KEY = "sk-or-test-0000000000";
    process.env.OWN_MODEL_KEYS = LIST;
  });

  afterEach(() => {
    resetProvider();
    process.env = { ...originalEnv };
  });

  it("builds a chosen key once, and a reset drops it, so a changed list is read again", async () => {
    const first = await resolveSourceProvider({ kind: "key", keyId: "k-groq" }, "openrouter", "llama-3.3-70b-versatile");
    const second = await resolveSourceProvider({ kind: "key", keyId: "k-groq" }, "openrouter", "llama-3.3-70b-versatile");
    expect(first.kind).toBe("chosen");
    expect(second).toBe(first);
    expect(first.kind === "chosen" && first.provider.displayName).toBe("Groq");

    process.env.OWN_MODEL_KEYS = JSON.stringify({ ...JSON.parse(LIST), keys: [] });
    resetProvider();
    expect(await resolveSourceProvider({ kind: "key", keyId: "k-groq" }, "openrouter", "x")).toEqual({
      kind: "stale",
      reason: "key_removed",
      name: null,
    });
  });

  it("the default key is the default, and a stale answer is never kept", async () => {
    expect(await resolveSourceProvider({ kind: "key", keyId: "k-router" }, "openrouter", "openai/gpt-5")).toEqual({
      kind: "default",
    });
    expect((await resolveSourceProvider({ kind: "vex" }, "openrouter", "openai/gpt-5")).kind).toBe("stale");
    process.env.VEX_CLOUD_SESSION_TOKEN = "vex-session-test";
    expect((await resolveSourceProvider({ kind: "vex" }, "openrouter", "openai/gpt-5")).kind).toBe("chosen");
  });
});

