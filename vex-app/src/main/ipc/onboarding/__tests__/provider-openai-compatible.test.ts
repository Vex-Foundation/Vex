/**
 * `providerPersist` for the user's own (OpenAI-compatible) provider.
 *
 * Pinned:
 *  - ONE real verify call before anything is written; a failed verify writes
 *    nothing and the provider is not reset;
 *  - a model the price table does not know must come with a context window,
 *    refused BY NAME before any call; a known model's window is never saved;
 *  - the key is the supplied one or the one stored for THIS preset; a preset
 *    that needs a key and has none is refused by name;
 *  - a stored Custom key never follows a changed address;
 *  - on success the engine's provider is reset, and nothing about the key
 *    appears in the response or a log line.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createTestWebContents,
  createTrustedSender,
  type TestIpcEvent,
} from "../../__tests__/test-sender.js";

type Handler = (event: TestIpcEvent, raw: unknown) => Promise<unknown>;

const handlers = new Map<string, Handler>();
const mockVerify = vi.fn();
const mockWriter = vi.fn();
const mockReadUnlockedSecret = vi.fn();
const mockReadEnvValue = vi.fn();
const mockResetProvider = vi.fn();
const mockLogInfo = vi.fn();

const KEY = "gsk-SUPPLIED-secret-111";
const STORED = "gsk-STORED-secret-000";

vi.mock("electron", () => ({
  ipcMain: {
    handle: (channel: string, fn: Handler) => {
      handlers.set(channel, fn);
    },
    removeHandler: (channel: string) => {
      handlers.delete(channel);
    },
  },
  app: { isPackaged: true },
}));

vi.mock("../../../onboarding/openai-compatible-test-client.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../onboarding/openai-compatible-test-client.js")>()),
  verifyOpenAICompatibleConnection: (input: unknown, opts: unknown) => mockVerify(input, opts),
}));
vi.mock("../../../onboarding/provider-writer.js", () => ({
  writeProvider: (input: unknown) => mockWriter(input),
}));
vi.mock("../../../onboarding/env-state.js", () => ({
  readEnvValue: (file: string, key: string) => mockReadEnvValue(file, key),
}));
vi.mock("../../../secrets/session.js", () => ({
  readUnlockedSecret: (key: string) => mockReadUnlockedSecret(key),
}));
vi.mock("../../../onboarding/env-write-mutex.js", () => ({
  withEnvWriteLock: <T>(fn: () => Promise<T>) => fn(),
}));
vi.mock("../../../logger/index.js", () => ({
  log: {
    info: (...args: unknown[]) => mockLogInfo(...args),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  },
}));
vi.mock("@vex-lib/runtime-env.js", () => ({ loadProviderDotenv: vi.fn() }));
vi.mock("@vex-agent/inference/registry.js", () => ({ resetProvider: () => mockResetProvider() }));

const { registerProviderHandler } = await import("../provider.js");
const { registerOpenAICompatibleModelsHandler } = await import("../provider-models.js");
const { CH } = await import("@shared/ipc/channels.js");

const trustedSender = createTrustedSender({ sender: createTestWebContents() });

interface Reply {
  ok: boolean;
  data?: { fieldsWritten: string[]; verifiedLatencyMs: number };
  error?: { code: string; message: string };
}

async function persist(payload: unknown): Promise<Reply> {
  registerProviderHandler();
  const fn = handlers.get(CH.onboarding.providerPersist)!;
  return (await fn(trustedSender, { requestId: "req-1", payload })) as Reply;
}

beforeEach(() => {
  handlers.clear();
  mockVerify.mockReset();
  mockWriter.mockReset();
  mockReadUnlockedSecret.mockReset();
  mockReadEnvValue.mockReset();
  mockResetProvider.mockReset();
  mockLogInfo.mockReset();
  mockVerify.mockResolvedValue({ ok: true, data: { latencyMs: 40, toolCallSeen: true } });
  mockWriter.mockResolvedValue({ ok: true, data: { fieldsWritten: ["AGENT_MODEL", "AGENT_PROVIDER"] } });
  mockReadUnlockedSecret.mockResolvedValue({ ok: true, data: null });
  mockReadEnvValue.mockResolvedValue(null);
});

afterEach(() => {
  handlers.clear();
  vi.clearAllMocks();
});

function verifiedWith(): { baseUrl: string; apiKey: string | null; model: string; preset: { id: string } } {
  return mockVerify.mock.calls[0]?.[0] as never;
}

describe("providerPersist for an OpenAI-compatible provider", () => {
  it("verifies a known model with the supplied key, then writes it and resets the provider", async () => {
    const reply = await persist({ provider: "openai-compatible", preset: "groq", apiKey: KEY, model: "llama-3.3-70b-versatile" });
    expect(reply.ok).toBe(true);
    expect(mockVerify).toHaveBeenCalledTimes(1);
    expect(verifiedWith()).toMatchObject({
      baseUrl: "https://api.groq.com/openai/v1",
      apiKey: KEY,
      model: "llama-3.3-70b-versatile",
      preset: { id: "groq" },
    });
    expect(mockWriter).toHaveBeenCalledWith({
      provider: "openai-compatible",
      preset: "groq",
      model: "llama-3.3-70b-versatile",
      apiKey: KEY,
    });
    expect(mockResetProvider).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(reply)).not.toContain(KEY);
    expect(JSON.stringify(mockLogInfo.mock.calls)).not.toContain(KEY);
  });

  it("never saves a window the price table already knows", async () => {
    await persist({ provider: "openai-compatible", preset: "groq", apiKey: KEY, model: "llama-3.3-70b-versatile", contextWindow: 4_096 });
    expect(mockWriter.mock.calls[0]?.[0]).not.toHaveProperty("contextWindow");
  });

  it("refuses an unknown model without a context window, before any call", async () => {
    const reply = await persist({ provider: "openai-compatible", preset: "ollama", model: "qwen3:8b" });
    expect(reply.ok).toBe(false);
    expect(reply.error?.code).toBe("provider.context_window_required");
    expect(mockVerify).not.toHaveBeenCalled();
    expect(mockWriter).not.toHaveBeenCalled();
  });

  it("saves the window the user gave for an unknown model", async () => {
    const reply = await persist({ provider: "openai-compatible", preset: "ollama", model: "qwen3:8b", contextWindow: 32_768 });
    expect(reply.ok).toBe(true);
    expect(verifiedWith()).toMatchObject({ baseUrl: "http://localhost:11434/v1", apiKey: null });
    expect(mockWriter.mock.calls[0]?.[0]).toMatchObject({ preset: "ollama", contextWindow: 32_768 });
  });

  it("writes nothing when the verify call fails", async () => {
    mockVerify.mockResolvedValue({
      ok: false,
      error: { code: "provider.invalid_api_key", domain: "onboarding", message: "Groq rejected the API key.", retryable: false, userActionable: true, redacted: true },
    });
    const reply = await persist({ provider: "openai-compatible", preset: "groq", apiKey: KEY, model: "llama-3.3-70b-versatile" });
    expect(reply.error?.code).toBe("provider.invalid_api_key");
    expect(mockWriter).not.toHaveBeenCalled();
    expect(mockResetProvider).not.toHaveBeenCalled();
  });

  it("verifies a keep-key save with the key stored for THIS preset", async () => {
    mockReadUnlockedSecret.mockResolvedValue({ ok: true, data: STORED });
    const reply = await persist({ provider: "openai-compatible", preset: "groq", model: "llama-3.3-70b-versatile" });
    expect(reply.ok).toBe(true);
    expect(mockReadUnlockedSecret).toHaveBeenCalledWith("GROQ_API_KEY");
    expect(verifiedWith().apiKey).toBe(STORED);
    expect(mockWriter.mock.calls[0]?.[0]).not.toHaveProperty("apiKey");
    expect(JSON.stringify(reply)).not.toContain(STORED);
  });

  it("refuses a hosted preset with no key supplied or stored", async () => {
    const reply = await persist({ provider: "openai-compatible", preset: "openai", model: "gpt-5" });
    expect(reply.error?.code).toBe("provider.api_key_required");
    expect(reply.error?.message).toContain("OpenAI");
    expect(mockVerify).not.toHaveBeenCalled();
  });

  it("verifies Custom at the normalised address and keeps a stored key only for the same address", async () => {
    mockReadUnlockedSecret.mockResolvedValue({ ok: true, data: STORED });
    mockReadEnvValue.mockResolvedValue("https://llm.example.com/v1");
    const same = await persist({
      provider: "openai-compatible",
      preset: "custom",
      baseUrl: "https://LLM.example.com/v1/",
      model: "m",
      contextWindow: 65_536,
    });
    expect(same.ok).toBe(true);
    expect(verifiedWith()).toMatchObject({ baseUrl: "https://llm.example.com/v1", apiKey: STORED });
    expect(mockWriter.mock.calls[0]?.[0]).toMatchObject({ baseUrl: "https://llm.example.com/v1" });

    mockVerify.mockClear();
    const moved = await persist({
      provider: "openai-compatible",
      preset: "custom",
      baseUrl: "https://other.example.com/v1",
      model: "m",
      contextWindow: 65_536,
    });
    expect(moved.error?.code).toBe("provider.api_key_required");
    expect(mockVerify).not.toHaveBeenCalled();
  });

  it("refuses a Custom address the rule does not allow, by validation", async () => {
    const reply = await persist({
      provider: "openai-compatible",
      preset: "custom",
      baseUrl: "http://example.com/v1",
      model: "m",
      contextWindow: 65_536,
    });
    expect(reply.ok).toBe(false);
    expect(JSON.stringify(reply)).not.toContain("example.com");
    expect(mockVerify).not.toHaveBeenCalled();
  });
});

describe("providerListOpenAICompatibleModels", () => {
  it("lists a hosted preset's models with the typed key, before anything is saved", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ data: [{ id: "llama-3.3-70b-versatile" }] }), { status: 200 }),
    );
    try {
      registerOpenAICompatibleModelsHandler();
      const fn = handlers.get(CH.onboarding.providerListOpenAICompatibleModels)!;
      const reply = (await fn(trustedSender, { requestId: "req-2", payload: { preset: "groq", apiKey: KEY } })) as {
        ok: boolean;
        data?: { models: { modelId: string; toolSupport: string }[]; source: string };
      };
      expect(reply.ok).toBe(true);
      expect(reply.data?.models).toMatchObject([{ modelId: "llama-3.3-70b-versatile", toolSupport: "supported" }]);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      const [url, init] = fetchSpy.mock.calls[0] ?? [];
      expect(String(url)).toBe("https://api.groq.com/openai/v1/models");
      expect((init?.headers as Record<string, string>).authorization).toBe(`Bearer ${KEY}`);
      expect(mockWriter).not.toHaveBeenCalled();
      expect(JSON.stringify(reply)).not.toContain(KEY);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("names the preset on a rejected key and echoes nothing", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ error: { message: `bad ${KEY}` } }), { status: 401 }),
    );
    try {
      registerOpenAICompatibleModelsHandler();
      const fn = handlers.get(CH.onboarding.providerListOpenAICompatibleModels)!;
      const reply = (await fn(trustedSender, { requestId: "req-3", payload: { preset: "groq", apiKey: KEY } })) as Reply;
      expect(reply.error?.code).toBe("provider.invalid_api_key");
      expect(reply.error?.message).toContain("Groq");
      expect(JSON.stringify(reply)).not.toContain(KEY);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("refuses a hosted preset with no key typed or stored, without a request", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    try {
      registerOpenAICompatibleModelsHandler();
      const fn = handlers.get(CH.onboarding.providerListOpenAICompatibleModels)!;
      const reply = (await fn(trustedSender, { requestId: "req-4", payload: { preset: "openai" } })) as Reply;
      expect(reply.error?.code).toBe("provider.api_key_required");
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
