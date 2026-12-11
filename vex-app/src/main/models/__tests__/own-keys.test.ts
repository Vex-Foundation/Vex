/**
 * The own-keys store (`main/models/own-keys.ts`) over fake seams: the vault,
 * the selection writer and the one-call verifier are in-memory doubles.
 * Fake keys only; nothing reads the real vault, `.env` or a provider.
 */

import { describe, expect, it } from "vitest";
import { ok, err, type Result } from "@shared/ipc/result.js";
import { VAULT_SECRET_KEYS, type VaultSecretKey } from "@vex-lib/secret-keys.js";
import type { OwnModelKey } from "@vex-agent/inference/own-keys.js";
import { OWN_KEY_PROVIDER_IDS as ENGINE_IDS } from "@vex-agent/inference/own-keys.js";
import { NATIVE_PROVIDER_KEY_ENV } from "@vex-lib/secret-keys.js";
import { NATIVE_PROVIDER_KEY_NAMES } from "@shared/schemas/provider.js";
import { OWN_KEY_PROVIDER_IDS as SHARED_IDS, ownKeysStateSchema } from "@shared/schemas/own-model-keys.js";
import { createOwnKeysStore, type OwnKeysDeps, type Selection } from "../own-keys.js";

const OPENAI_KEY = "sk-test-openai-000000000000ABCD";
const GROQ_KEY = "gsk-test-groq-0000000000000WXYZ";
const ROUTER_KEY = "sk-or-v1-test-0000000000000_QAA";
// Fake key shapes, built at run time so no key-shaped literal sits in source.
const CLAUDE_KEY = `sk-ant-api03-${"0".repeat(36)}CLDE`;
const GEMINI_KEY = `AIza${"0".repeat(31)}GMNI`;

const SLOTS: Readonly<Record<OwnModelKey["provider"], VaultSecretKey>> = {
  openrouter: "OPENROUTER_API_KEY",
  anthropic: "ANTHROPIC_API_KEY",
  gemini: "GEMINI_API_KEY",
  openai: "OPENAI_API_KEY",
  deepseek: "DEEPSEEK_API_KEY",
  groq: "GROQ_API_KEY",
  mistral: "MISTRAL_API_KEY",
  xai: "XAI_API_KEY",
  ollama: "OLLAMA_API_KEY",
  lmstudio: "LMSTUDIO_API_KEY",
  custom: "CUSTOM_MODEL_API_KEY",
};

interface Harness {
  readonly store: ReturnType<typeof createOwnKeysStore>;
  readonly vault: Map<VaultSecretKey, string>;
  readonly applied: OwnModelKey[];
  readonly verified: string[];
  readonly refuse: Set<string>;
  readonly world: { active: "own" | "vex" | "none"; signedIn: boolean; selection: Selection | null };
}

function harness(
  initial: ReadonlyArray<readonly [VaultSecretKey, string]> = [],
  active: "own" | "vex" | "none" = "none",
  selection: Selection | null = null,
): Harness {
  const vault = new Map<VaultSecretKey, string>(initial);
  const applied: OwnModelKey[] = [];
  const verified: string[] = [];
  const refuse = new Set<string>();
  const world: Harness["world"] = { active, signedIn: true, selection };
  let ids = 0;
  const deps: OwnKeysDeps = {
    readSecret: async (key) => ok(vault.get(key) ?? null),
    writeSecrets: async (updates) => {
      for (const key of Object.keys(updates)) {
        const slot = VAULT_SECRET_KEYS.find((candidate) => candidate === key);
        if (slot === undefined) continue;
        const value = updates[slot];
        if (value === null || value === undefined) vault.delete(slot);
        else vault.set(slot, value);
      }
      return ok(undefined);
    },
    vexSignedIn: async () => world.signedIn,
    probeActive: async () => ({ active: world.active, model: world.active === "vex" ? "vex/model-a" : null }),
    readSelection: async () => world.selection,
    applySelection: async (key, _correlationId) => {
      applied.push(key);
      world.active = "own";
      world.selection = { provider: key.provider, model: key.model, baseUrl: key.baseUrl, contextWindow: key.contextWindow };
      const slot = SLOTS[key.provider];
      if (key.apiKey === null) vault.delete(slot);
      else vault.set(slot, key.apiKey);
      return ok(undefined);
    },
    verify: async (draft, correlationId): Promise<Result<unknown>> => {
      verified.push(draft.model);
      if (draft.apiKey !== null && refuse.has(draft.apiKey)) {
        return err({
          code: "provider.invalid_api_key",
          domain: "onboarding",
          message: "The provider refused the key.",
          retryable: false,
          userActionable: true,
          redacted: true,
          correlationId,
        });
      }
      return ok({ latencyMs: 5 });
    },
    vexModels: async () => ["vex/model-a", "openai/gpt-5"],
    reloadEngine: async () => undefined,
    lock: (fn) => fn(),
    now: () => new Date("2026-12-10T12:00:00.000Z"),
    newId: () => `k_${String(++ids)}`,
  };
  return { store: createOwnKeysStore(deps), vault, applied, verified, refuse, world };
}

function data<T>(result: Result<T>): T {
  if (!result.ok) throw new Error(`expected ok, got ${result.error.code}`);
  return result.data;
}

describe("the own-keys store", () => {
  it("lists the same providers as the engine, with the same vault slots for the direct ones", () => {
    expect([...SHARED_IDS]).toEqual([...ENGINE_IDS]);
    expect(NATIVE_PROVIDER_KEY_NAMES).toEqual(NATIVE_PROVIDER_KEY_ENV);
  });

  it("adds a Claude key after one check, makes it the default, and keeps only its tail", async () => {
    const h = harness();
    const state = data(
      await h.store.add({ provider: "anthropic", apiKey: CLAUDE_KEY, model: "claude-sonnet-5-5" }, "c1", undefined),
    );
    expect(h.verified).toEqual(["claude-sonnet-5-5"]);
    expect(state.keys).toEqual([
      expect.objectContaining({ provider: "anthropic", model: "claude-sonnet-5-5", keyTail: "CLDE", status: "verified", isDefault: true }),
    ]);
    expect(h.applied.map((key) => key.provider)).toEqual(["anthropic"]);
    // A model the price table knows saves no window of its own.
    expect(h.applied[0]?.contextWindow).toBeNull();
    expect(h.vault.get("ANTHROPIC_API_KEY")).toBe(CLAUDE_KEY);
    expect(JSON.stringify(state)).not.toContain(CLAUDE_KEY);
  });

  it("saves the window a Gemini list reported for a model the price table does not know", async () => {
    const h = harness();
    data(
      await h.store.add(
        { provider: "gemini", apiKey: GEMINI_KEY, model: "gemini-9-flash-experimental", contextWindow: 1_048_576 },
        "c1",
        undefined,
      ),
    );
    expect(h.applied[0]).toMatchObject({ provider: "gemini", contextWindow: 1_048_576 });
    expect(h.vault.get("GEMINI_API_KEY")).toBe(GEMINI_KEY);
  });

  it("a Gemini key is a backup behind a Claude default, and removing it erases its slot", async () => {
    const h = harness();
    data(await h.store.add({ provider: "anthropic", apiKey: CLAUDE_KEY, model: "claude-sonnet-5-5" }, "c1", undefined));
    const two = data(await h.store.add({ provider: "gemini", apiKey: GEMINI_KEY, model: "gemini-2.5-pro" }, "c2", undefined));
    expect(two.keys.map((key) => [key.provider, key.isDefault])).toEqual([
      ["anthropic", true],
      ["gemini", false],
    ]);
    // Only the default's slot holds a key until the Gemini key runs.
    expect(h.vault.has("GEMINI_API_KEY")).toBe(false);
    data(await h.store.makeDefault("k_2", "c3"));
    expect(h.vault.get("GEMINI_API_KEY")).toBe(GEMINI_KEY);
    data(await h.store.makeDefault("k_1", "c4"));
    data(await h.store.remove("k_2", "c5"));
    expect(h.vault.has("GEMINI_API_KEY")).toBe(false);
  });

  it("migrates a configured Claude selection as the verified default", async () => {
    const h = harness([["ANTHROPIC_API_KEY", CLAUDE_KEY]], "own", {
      provider: "anthropic",
      model: "claude-haiku-5-5",
      baseUrl: null,
      contextWindow: null,
    });
    const state = data(await h.store.list());
    expect(state.keys).toEqual([
      expect.objectContaining({ id: "legacy-anthropic", provider: "anthropic", model: "claude-haiku-5-5", isDefault: true }),
    ]);
  });

  it("starts empty, and the first key becomes the default and runs chats", async () => {
    const h = harness();
    expect(data(await h.store.list()).keys).toEqual([]);
    const state = data(await h.store.add({ provider: "openai", apiKey: OPENAI_KEY, model: "gpt-5" }, "c1", undefined));
    expect(ownKeysStateSchema.parse(state)).toEqual(state);
    expect(state.keys).toEqual([
      expect.objectContaining({ id: "k_1", provider: "openai", model: "gpt-5", keyTail: "ABCD", status: "verified", isDefault: true }),
    ]);
    expect(h.applied.map((key) => key.id)).toEqual(["k_1"]);
    expect(JSON.stringify(state)).not.toContain(OPENAI_KEY);
  });

  it("never saves a key the provider refused", async () => {
    const h = harness();
    h.refuse.add(OPENAI_KEY);
    const result = await h.store.add({ provider: "openai", apiKey: OPENAI_KEY, model: "gpt-5" }, "c1", undefined);
    expect(result.ok).toBe(false);
    expect(h.vault.has("OWN_MODEL_KEYS")).toBe(false);
    expect(h.applied).toEqual([]);
  });

  it("asks for the window of a model the price table does not know, before any call", async () => {
    const h = harness();
    const result = await h.store.add({ provider: "groq", apiKey: GROQ_KEY, model: "not-a-known-model-xyz" }, "c1", undefined);
    expect(result.ok ? null : result.error.code).toBe("provider.context_window_required");
    expect(h.verified).toEqual([]);
  });

  it("a second key does not take over, and adding while Vex Inference runs never switches", async () => {
    const h = harness([], "vex");
    data(await h.store.add({ provider: "openai", apiKey: OPENAI_KEY, model: "gpt-5" }, "c1", undefined));
    const state = data(await h.store.add({ provider: "openrouter", apiKey: ROUTER_KEY, model: "anthropic/claude-sonnet-4.5" }, "c2", undefined));
    expect(state.defaultId).toBe("k_1");
    expect(state.active).toBe("vex");
    expect(h.applied).toEqual([]);
  });

  it("make default rewrites the running selection only while own keys run", async () => {
    const h = harness([], "none");
    data(await h.store.add({ provider: "openai", apiKey: OPENAI_KEY, model: "gpt-5" }, "c1", undefined));
    data(await h.store.add({ provider: "openrouter", apiKey: ROUTER_KEY, model: "anthropic/claude-sonnet-4.5" }, "c2", undefined));
    const state = data(await h.store.makeDefault("k_2", "c3"));
    expect(state.defaultId).toBe("k_2");
    expect(h.applied.map((key) => key.id)).toEqual(["k_1", "k_2"]);
  });

  it("check again records a failure, and a failed key cannot become the default", async () => {
    const h = harness();
    data(await h.store.add({ provider: "openai", apiKey: OPENAI_KEY, model: "gpt-5" }, "c1", undefined));
    data(await h.store.add({ provider: "openrouter", apiKey: ROUTER_KEY, model: "anthropic/claude-sonnet-4.5" }, "c2", undefined));
    h.refuse.add(ROUTER_KEY);
    const checked = data(await h.store.check("k_2", "c3", undefined));
    expect(checked.keys[1]).toMatchObject({ status: "failed", failureCode: "provider.invalid_api_key" });
    const refused = await h.store.makeDefault("k_2", "c4");
    expect(refused.ok).toBe(false);
  });

  it("removing the default hands over to the next verified key and erases the removed key's slot", async () => {
    const h = harness();
    data(await h.store.add({ provider: "openai", apiKey: OPENAI_KEY, model: "gpt-5" }, "c1", undefined));
    data(await h.store.add({ provider: "openrouter", apiKey: ROUTER_KEY, model: "anthropic/claude-sonnet-4.5" }, "c2", undefined));
    h.vault.set("OPENAI_API_KEY", OPENAI_KEY);
    const state = data(await h.store.remove("k_1", "c3"));
    expect(state.defaultId).toBe("k_2");
    expect(h.applied.at(-1)?.id).toBe("k_2");
    expect(h.vault.has("OPENAI_API_KEY")).toBe(false);
  });

  it("refuses to remove the key chats run on when nothing verified can take over", async () => {
    const h = harness();
    data(await h.store.add({ provider: "openai", apiKey: OPENAI_KEY, model: "gpt-5" }, "c1", undefined));
    const result = await h.store.remove("k_1", "c2");
    expect(result.ok).toBe(false);
    expect(data(await h.store.list()).keys).toHaveLength(1);
  });

  it("Fallback needs a Vex Inference sign-in, and picks a model Vex Inference offers", async () => {
    const h = harness();
    data(await h.store.add({ provider: "openai", apiKey: OPENAI_KEY, model: "gpt-5" }, "c1", undefined));
    h.world.signedIn = false;
    expect((await h.store.setFallback(true, "c2", undefined)).ok).toBe(false);
    expect(data(await h.store.list()).fallback).toEqual({ on: false, model: null, blocked: "vex_signed_out" });
    h.world.signedIn = true;
    const on = data(await h.store.setFallback(true, "c3", undefined));
    expect(on.fallback).toEqual({ on: true, model: "vex/model-a", blocked: null });
    const off = data(await h.store.setFallback(false, "c4", undefined));
    expect(off.fallback.on).toBe(false);
  });

  it("migrates nothing when no own provider is configured", async () => {
    const h = harness([["OPENROUTER_API_KEY", ROUTER_KEY]], "vex", null);
    expect(data(await h.store.list()).keys).toEqual([]);
  });

  it("migrates the configured OpenRouter key as the verified default, saved by the first change", async () => {
    const h = harness([["OPENROUTER_API_KEY", ROUTER_KEY]], "own", {
      provider: "openrouter",
      model: "anthropic/claude-sonnet-4.5",
      baseUrl: null,
      contextWindow: null,
    });
    const listed = data(await h.store.list());
    expect(listed.keys).toEqual([
      expect.objectContaining({ id: "legacy-openrouter", keyTail: "_QAA", status: "verified", isDefault: true }),
    ]);
    expect(h.vault.has("OWN_MODEL_KEYS")).toBe(false);
    data(await h.store.add({ provider: "openai", apiKey: OPENAI_KEY, model: "gpt-5" }, "c1", undefined));
    const saved = data(await h.store.list());
    expect(saved.keys.map((key) => key.id)).toEqual(["legacy-openrouter", "k_1"]);
    expect(saved.defaultId).toBe("legacy-openrouter");
    expect(h.applied).toEqual([]);
  });

  it("migrates a keyless local endpoint with its window", async () => {
    const h = harness([], "own", { provider: "ollama", model: "qwen3:8b", baseUrl: null, contextWindow: 32768 });
    expect(data(await h.store.list()).keys).toEqual([
      expect.objectContaining({ id: "legacy-ollama", provider: "ollama", keyTail: null, isDefault: true }),
    ]);
  });

  it("follows a setup-step change of the running key", async () => {
    const h = harness();
    data(await h.store.add({ provider: "openai", apiKey: OPENAI_KEY, model: "gpt-5" }, "c1", undefined));
    // The setup step saved OpenRouter: the selection and its slot changed.
    h.world.selection = { provider: "openrouter", model: "anthropic/claude-sonnet-4.5", baseUrl: null, contextWindow: null };
    h.vault.set("OPENROUTER_API_KEY", ROUTER_KEY);
    const state = data(await h.store.list());
    expect(state.keys.map((key) => [key.id, key.isDefault])).toEqual([
      ["k_1", false],
      ["setup-openrouter", true],
    ]);
    // A model change on the same key updates that row.
    h.world.selection = { provider: "openrouter", model: "openai/gpt-5", baseUrl: null, contextWindow: null };
    const again = data(await h.store.list());
    expect(again.keys.find((key) => key.isDefault)?.model).toBe("openai/gpt-5");
  });

  it("use my keys puts the default back as the running selection", async () => {
    const h = harness([], "vex");
    data(await h.store.add({ provider: "openai", apiKey: OPENAI_KEY, model: "gpt-5" }, "c1", undefined));
    expect(h.applied).toEqual([]);
    const state = data(await h.store.useOwnKeys("c2"));
    expect(h.applied.map((key) => key.id)).toEqual(["k_1"]);
    expect(state.active).toBe("own");
  });
});
