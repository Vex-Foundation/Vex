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
