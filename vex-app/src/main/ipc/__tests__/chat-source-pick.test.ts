/**
 * A chat's chosen source (VEX Cloud's per-chat key) in main: which source a
 * pick names is read against the same key list the engine reads; the pick
 * check refuses a removed or unverified key, a signed-out Vex Inference, a
 * pick named for another backend than its key's, and a model that is not on
 * the chosen key's own list (its endpoint's, by the pickable rule, or
 * OpenRouter's catalogue); a source that is the default is dropped; and a
 * failure names the chosen key's provider. Fake keys and injected lists; no
 * request reaches a provider.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import type { OwnModelKey, OwnModelKeys } from "@vex-agent/inference/own-keys.js";
import type { CheckModelPickDeps } from "../chat/model-pick.js";
import type { ChatSourceInputs } from "../../models/chat-source.js";

vi.mock("../../logger/index.js", () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

const { checkModelPick } = await import("../chat/model-pick.js");
const { chatSourceState, normalizeChatPick, endpointOfKey } = await import("../../models/chat-source.js");
const { failingBackend } = await import("../chat/failing-backend.js");
const { classifyEngineError } = await import("../chat/engine-failure-copy.js");

function key(id: string, provider: OwnModelKey["provider"], model: string, over: Partial<OwnModelKey> = {}): OwnModelKey {
  return {
    id,
    provider,
    baseUrl: null,
    apiKey: `sk-test-${id}-000000000000000000`,
    model,
    contextWindow: null,
    status: "verified",
    failureCode: null,
    checkedAt: null,
    ...over,
  };
}

const LIST: OwnModelKeys = {
  defaultId: "k_openai",
  fallbackToVexInference: false,
  fallbackModel: null,
  keys: [
    key("k_openai", "openai", "gpt-5"),
    key("k_groq", "groq", "llama-3.3-70b-versatile"),
    key("k_router", "openrouter", "anthropic/claude-sonnet-4.5"),
    key("k_unchecked", "deepseek", "deepseek-chat", { status: "unchecked" }),
    key("k_claude", "anthropic", "claude-sonnet-5-5"),
    key("k_gemini", "gemini", "gemini-2.5-pro"),
  ],
};

const OWN: ChatSourceInputs = { list: LIST, signedIn: true, active: "openai-compatible" };
const signal = new AbortController().signal;

/** An endpoint's `/models` and a keyless catalogue, faked. */
function lists(endpointIds: readonly string[], catalogueIds: readonly string[] = []): CheckModelPickDeps {
  return {
    sourceInputs: OWN,
    loadEndpointCatalogue: async () => ({
      models: endpointIds.map((modelId) => ({
        modelId,
        contextLength: 131_072,
        maxOutputTokens: null,
        pricingInputPerMillion: null,
        pricingOutputPerMillion: null,
        toolSupport: "supported" as const,
      })),
      source: "endpoint" as const,
      priceTableDate: "2026-01-01",
    }),
    loadCatalogue: async () => catalogueIds,
  };
}

afterEach(() => {
  delete process.env.AGENT_PROVIDER;
  delete process.env.AGENT_PROVIDER_PRESET;
  delete process.env.AGENT_MODEL;
});

describe("what a chosen source is now", () => {
  it("the default key while chats run on own keys, and Vex Inference while they run there, are the default", () => {
    expect(chatSourceState({ kind: "key", keyId: "k_openai" }, OWN)).toEqual({ kind: "default" });
    expect(chatSourceState({ kind: "vex" }, { ...OWN, active: "vexcloud" })).toEqual({ kind: "default" });
    expect(chatSourceState({ kind: "key", keyId: "k_openai" }, { ...OWN, active: "vexcloud" }).kind).toBe("key");
  });

  it("a removed key, an unverified key and a signed-out Vex Inference are stale", () => {
    expect(chatSourceState({ kind: "key", keyId: "k_gone" }, OWN)).toEqual({
      kind: "stale",
      reason: "key_removed",
      name: null,
    });
    expect(chatSourceState({ kind: "key", keyId: "k_unchecked" }, OWN)).toEqual({
      kind: "stale",
      reason: "key_unverified",
      name: "Your DeepSeek key",
    });
    expect(chatSourceState({ kind: "vex" }, { ...OWN, signedIn: false })).toEqual({
      kind: "stale",
      reason: "signed_out",
      name: "Vex Inference",
    });
  });

  it("drops a source that is the default, so the chat follows the account's default", () => {
    expect(
      normalizeChatPick({ provider: "openai-compatible", modelId: "gpt-5", source: { kind: "key", keyId: "k_openai" } }, OWN),
    ).toEqual({ provider: "openai-compatible", modelId: "gpt-5" });
    const chosen = { provider: "openai-compatible" as const, modelId: "x", source: { kind: "key" as const, keyId: "k_groq" } };
    expect(normalizeChatPick(chosen, OWN)).toBe(chosen);
  });

  it("an OpenAI-compatible key's requests go to its preset's address with its own key", () => {
    const groq = LIST.keys[1];
    if (groq === undefined) throw new Error("fixture");
    expect(endpointOfKey(groq)).toMatchObject({ baseUrl: "https://api.groq.com/openai/v1", apiKey: groq.apiKey });
    const router = LIST.keys[2];
    if (router === undefined) throw new Error("fixture");
    expect(endpointOfKey(router)).toBeNull();
  });
});

describe("main checks a chat's chosen key before the turn", () => {
  const GROQ = { kind: "key", keyId: "k_groq" } as const;

  it("runs the chosen key's own model without reading any list", async () => {
    const unread: CheckModelPickDeps = {
      sourceInputs: OWN,
      loadEndpointCatalogue: () => Promise.reject(new Error("must not be read")),
      loadCatalogue: () => Promise.reject(new Error("must not be read")),
    };
    await expect(
      checkModelPick({ provider: "openai-compatible", modelId: "llama-3.3-70b-versatile", source: GROQ }, "c", signal, unread),
    ).resolves.toBeNull();
  });

  it("accepts another model the key's endpoint lists and the table knows, and refuses one it does not list", async () => {
    await expect(
      checkModelPick(
        { provider: "openai-compatible", modelId: "llama-3.1-8b-instant", source: GROQ },
        "c",
        signal,
        lists(["llama-3.3-70b-versatile", "llama-3.1-8b-instant"]),
      ),
    ).resolves.toBeNull();
    const refused = await checkModelPick(
      { provider: "openai-compatible", modelId: "llama-3.1-8b-instant", source: GROQ },
      "c",
      signal,
      lists(["llama-3.3-70b-versatile"]),
    );
    expect(refused?.message).toBe("Groq does not offer llama-3.1-8b-instant. Pick another model, then send.");
  });

  it("checks an OpenRouter key against OpenRouter's catalogue", async () => {
    const source = { kind: "key", keyId: "k_router" } as const;
    await expect(
      checkModelPick({ provider: "openrouter", modelId: "openai/gpt-5", source }, "c", signal, lists([], ["openai/gpt-5"])),
    ).resolves.toBeNull();
    const refused = await checkModelPick(
      { provider: "openrouter", modelId: "vendor/none", source },
      "c",
      signal,
      lists([], ["openai/gpt-5"]),
    );
    expect(refused?.message).toBe("OpenRouter does not offer vendor/none. Pick another model, then send.");
  });

  it("refuses a removed key, an unverified key and a signed-out Vex Inference by name", async () => {
    const gone = await checkModelPick(
      { provider: "openai-compatible", modelId: "x", source: { kind: "key", keyId: "k_gone" } },
      "c",
      signal,
      lists([]),
    );
    expect(gone?.message).toBe("The key this chat runs on is no longer in your keys. Pick a model again, then send.");
    const unchecked = await checkModelPick(
      { provider: "openai-compatible", modelId: "deepseek-chat", source: { kind: "key", keyId: "k_unchecked" } },
      "c",
      signal,
      lists([]),
    );
    expect(unchecked?.message).toBe(
      "Your DeepSeek key is not verified. Check it in Settings > Models, or pick another key, then send.",
    );
    const out = await checkModelPick(
      { provider: "vexcloud", modelId: "openai/gpt-5", source: { kind: "vex" } },
      "c",
      signal,
      { ...lists([], ["openai/gpt-5"]), sourceInputs: { ...OWN, signedIn: false } },
    );
    expect(out?.message).toContain("Vex Inference needs a sign-in");
  });

  it("checks a chat on Vex Inference against Vex Inference's list", async () => {
    const source = { kind: "vex" } as const;
    await expect(
      checkModelPick({ provider: "vexcloud", modelId: "openai/gpt-5", source }, "c", signal, lists([], ["openai/gpt-5"])),
    ).resolves.toBeNull();
    const missing = await checkModelPick(
      { provider: "vexcloud", modelId: "vendor/none", source },
      "c",
      signal,
      lists([], ["openai/gpt-5"]),
    );
    expect(missing?.message).toBe("Vex Inference does not offer vendor/none. Pick another model, then send.");
  });

  it("refuses a pick named for another backend than its key's", async () => {
    const refused = await checkModelPick(
      { provider: "openrouter", modelId: "llama-3.3-70b-versatile", source: GROQ },
      "c",
      signal,
      lists([]),
    );
    expect(refused?.message).toBe(
      "llama-3.3-70b-versatile was picked for OpenRouter, not your Groq key. Pick a model again, then send.",
    );
  });

  it("an unreadable list is the retryable refusal, never a pass", async () => {
    const refused = await checkModelPick(
      { provider: "openrouter", modelId: "openai/gpt-5", source: { kind: "key", keyId: "k_router" } },
      "c",
      signal,
      { sourceInputs: OWN, loadCatalogue: () => Promise.reject(new Error("down")) },
    );
    expect(refused?.code).toBe("provider.unavailable");
    expect(refused?.retryable).toBe(true);
  });

  it("a source that is the default is checked as a pick without one", async () => {
    process.env.AGENT_PROVIDER = "openai-compatible";
    process.env.AGENT_PROVIDER_PRESET = "openai";
    process.env.AGENT_MODEL = "gpt-5";
    await expect(
      checkModelPick(
        { provider: "openai-compatible", modelId: "gpt-5", source: { kind: "key", keyId: "k_openai" } },
        "c",
        signal,
        lists([]),
      ),
    ).resolves.toBeNull();
  });
});

describe("a chat on a chosen Claude or Gemini key is checked against that provider's own list", () => {
  const CLAUDE = { kind: "key", keyId: "k_claude" } as const;
  const GEMINI = { kind: "key", keyId: "k_gemini" } as const;

  function nativeLists(rows: readonly { readonly modelId: string; readonly pickable: boolean }[]) {
    const calls: { provider: string; apiKey: string }[] = [];
    const deps: CheckModelPickDeps = {
      sourceInputs: OWN,
      loadNativeCatalogue: async (provider, apiKey) => {
        calls.push({ provider, apiKey });
        return rows.map((row) => ({ option: { modelId: row.modelId }, pickable: row.pickable }));
      },
    };
    return { deps, calls };
  }

  it("runs the key's own model without reading its list", async () => {
    const { deps, calls } = nativeLists([]);
    await expect(
      checkModelPick({ provider: "anthropic", modelId: "claude-sonnet-5-5", source: CLAUDE }, "c", signal, deps),
    ).resolves.toBeNull();
    expect(calls).toEqual([]);
  });

  it("reads the list with the chosen key, accepts a pickable model, and names the provider when it refuses", async () => {
    const { deps, calls } = nativeLists([
      { modelId: "claude-opus-5-5", pickable: true },
      { modelId: "claude-unknown-window", pickable: false },
    ]);
    await expect(
      checkModelPick({ provider: "anthropic", modelId: "claude-opus-5-5", source: CLAUDE }, "c", signal, deps),
    ).resolves.toBeNull();
    expect(calls).toEqual([{ provider: "anthropic", apiKey: "sk-test-k_claude-000000000000000000" }]);
    const noWindow = await checkModelPick(
      { provider: "anthropic", modelId: "claude-unknown-window", source: CLAUDE },
      "c",
      signal,
      deps,
    );
    expect(noWindow?.message).toContain("Vex does not know the context window of claude-unknown-window on Anthropic.");
    const absent = await checkModelPick({ provider: "gemini", modelId: "gemini-nope", source: GEMINI }, "c", signal, deps);
    expect(absent?.message).toBe("Google Gemini does not offer gemini-nope. Pick another model, then send.");
  });

  it("refuses a pick named for another backend than the key's, and an unreadable list is the retryable refusal", async () => {
    const { deps } = nativeLists([]);
    const mismatch = await checkModelPick({ provider: "openrouter", modelId: "x", source: CLAUDE }, "c", signal, deps);
    expect(mismatch?.message).toBe("x was picked for OpenRouter, not your Anthropic key. Pick a model again, then send.");
    const failing: CheckModelPickDeps = {
      sourceInputs: OWN,
      loadNativeCatalogue: () => Promise.reject(new Error("unreachable")),
    };
    const unreadable = await checkModelPick({ provider: "gemini", modelId: "gemini-2.5-flash", source: GEMINI }, "c", signal, failing);
    expect(unreadable?.code).toBe("provider.unavailable");
    expect(unreadable?.retryable).toBe(true);
  });

  it("a failed turn on a chosen Claude or Gemini key names Anthropic or Google Gemini", async () => {
    const DEFAULT = { mode: "openai-compatible" as const, name: "OpenAI" };
    const noRead = async () => {
      throw new Error("must not be read");
    };
    expect(await failingBackend("s", { provider: "anthropic", modelId: "x", source: CLAUDE }, DEFAULT, OWN, noRead)).toEqual({
      mode: "anthropic",
      name: "Anthropic",
    });
    expect(await failingBackend("s", { provider: "gemini", modelId: "x", source: GEMINI }, DEFAULT, OWN, noRead)).toEqual({
      mode: "gemini",
      name: "Google Gemini",
    });
  });
});

describe("a failed turn on a chosen key names that key's provider", () => {
  const DEFAULT = { mode: "openai-compatible" as const, name: "OpenAI" };
  const noRead = async () => {
    throw new Error("must not be read");
  };

  it("the pick sent with the turn decides", async () => {
    expect(
      await failingBackend("s", { provider: "openai-compatible", modelId: "x", source: { kind: "key", keyId: "k_groq" } }, DEFAULT, OWN, noRead),
    ).toEqual({ mode: "openai-compatible", name: "Groq" });
    expect(
      await failingBackend("s", { provider: "openrouter", modelId: "x", source: { kind: "key", keyId: "k_router" } }, DEFAULT, OWN, noRead),
    ).toEqual({ mode: "openrouter", name: "OpenRouter" });
    expect(await failingBackend("s", { provider: "vexcloud", modelId: "x", source: { kind: "vex" } }, DEFAULT, OWN, noRead)).toEqual({
      mode: "vexcloud",
      name: "Vex Inference",
    });
    expect(await failingBackend("s", { provider: "openai-compatible", modelId: "gpt-5" }, DEFAULT, OWN, noRead)).toBe(DEFAULT);
  });

  it("without one, the session's saved pick does; an unreadable pick names the default", async () => {
    const saved = async () => ({
      ok: true as const,
      data: { provider: "openai-compatible" as const, modelId: "x", source: { kind: "key" as const, keyId: "k_groq" }, updatedAt: "2026-12-10T10:00:00.000Z" },
    });
    expect(await failingBackend("s", undefined, DEFAULT, OWN, saved)).toEqual({ mode: "openai-compatible", name: "Groq" });
    expect(await failingBackend("s", undefined, DEFAULT, OWN, noRead)).toBe(DEFAULT);
  });

  it("a refusal for a chosen source that cannot run says what to do", () => {
    const refusal = (sourceReason: string) =>
      Object.assign(new Error("x"), {
        code: "session_model_unavailable",
        modelId: "llama-3.1-8b-instant",
        provider: "openai-compatible",
        reason: "source_unavailable",
        sourceReason,
      });
    expect(classifyEngineError(refusal("key_removed"), "c").message).toBe(
      "The key this chat runs on is no longer in your keys. Pick a model in the composer, then retry.",
    );
    expect(classifyEngineError(refusal("model_unavailable"), "c").message).toBe(
      "The key this chat runs on no longer offers llama-3.1-8b-instant. Pick another model in the composer, then retry.",
    );
    expect(classifyEngineError(refusal("signed_out"), "c").message).toContain("needs a sign-in");
  });
});
