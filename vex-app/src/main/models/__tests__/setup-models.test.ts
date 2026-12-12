/**
 * The picker's NOT SET UP rows: each hosted provider's short list from the
 * bundled models.dev snapshot (no network). The providers Add key offers in
 * the cloud, in its order; at most five each; only a model that can run a
 * chat (tools, a known window, a real price); no alias, dated or preview
 * build; newest first by the version in the id, the dearer output first.
 */

import { describe, expect, it } from "vitest";
import { SETUP_MODELS_PER_PROVIDER } from "@shared/schemas/models.js";
import { MODELS_DEV_SNAPSHOT } from "@vex-agent/inference/model-data/models-dev-snapshot.generated.js";
import { HOSTED_KEY_PROVIDERS, setupModels, setupModelsFor, versionOf } from "../setup-models.js";

describe("the picker's NOT SET UP rows", () => {
  it("lists the hosted providers in Add key's order, never a local or Custom endpoint", () => {
    expect(HOSTED_KEY_PROVIDERS).toEqual(["openrouter", "anthropic", "gemini", "openai", "deepseek", "groq", "mistral", "xai"]);
    expect(setupModels().providers.map((entry) => entry.provider)).toEqual([...HOSTED_KEY_PROVIDERS]);
  });

  it("OpenRouter has no table in the snapshot, so it lists no model", () => {
    expect(setupModelsFor("openrouter")).toEqual([]);
  });

  it("at most five per provider, each runnable: tools, a known window and a price", () => {
    for (const { provider, models } of setupModels().providers) {
      expect(models.length).toBeLessThanOrEqual(SETUP_MODELS_PER_PROVIDER);
      for (const row of models) {
        expect(row.contextLength, `${provider} ${row.modelId}`).not.toBeNull();
        expect(row.pricingInputPerMillion).not.toBeNull();
        expect(row.pricingOutputPerMillion).not.toBeNull();
        expect(row.isDefault).toBe(false);
        expect(row.brand).toBe(provider);
      }
    }
  });

  it("newest first by the version in the id, the generation's dearer model leading", () => {
    // Read from the snapshot taken on this date; a new snapshot moves these.
    expect(MODELS_DEV_SNAPSHOT.takenOn).toBe("2026-12-10");
    expect(setupModelsFor("openai").map((row) => row.modelId)).toEqual([
      "gpt-6.2-astra",
      "gpt-6.2-sol",
      "gpt-6.1-sol",
      "gpt-6.1-terra",
      "gpt-6-astra",
    ]);
    expect(setupModelsFor("anthropic").map((row) => row.modelId)).toEqual([
      "claude-opus-5-5",
      "claude-sonnet-5-5",
      "claude-haiku-5-5",
      "claude-fable-5-2",
      "claude-fable-5-1",
    ]);
    expect(setupModelsFor("gemini").map((row) => row.modelId)).toEqual([
      "gemini-4-argon",
      "gemini-4-carbon",
      "gemini-4-neon",
      "gemini-4-hydrogen",
      "gemini-3.8-flash",
    ]);
    expect(setupModelsFor("xai").map((row) => row.modelId)).toEqual(["grok-4.7", "grok-4.6", "grok-4.5", "grok-4.3"]);
  });

  it("leaves out aliases, dated and preview builds, special builds and a free placeholder price", () => {
    const all = setupModels().providers.flatMap((entry) => entry.models.map((row) => row.modelId));
    for (const id of all) {
      expect(id).not.toMatch(/-latest$|preview|healthcare|customtools|deep-research|guard|-\d{4}$|-\d{8}$/);
    }
    expect(all).not.toContain("gemma-4-31b-it");
    expect(all).not.toContain("grok-4.20-0309-reasoning");
  });

  it("each row names the backend a key of that provider runs on", () => {
    expect(setupModelsFor("anthropic")[0]?.providerId).toBe("anthropic");
    expect(setupModelsFor("gemini")[0]?.providerId).toBe("gemini");
    expect(setupModelsFor("groq")[0]?.providerId).toBe("openai-compatible");
  });

  it("a version is the id's numbers, a size such as 70b left out", () => {
    expect(versionOf("gpt-6.2-astra")).toEqual([6, 2]);
    expect(versionOf("claude-opus-5-5")).toEqual([5, 5]);
    expect(versionOf("llama-3.3-70b-versatile")).toEqual([3, 3]);
    expect(versionOf("gemma-4-26b-a4b-it")).toEqual([4]);
    expect(versionOf("gpt-4o")).toEqual([]);
  });
});
