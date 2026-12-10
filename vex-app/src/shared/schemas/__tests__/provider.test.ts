import { describe, expect, it } from "vitest";
import {
  OPENAI_COMPATIBLE_KEY_NAMES,
  OPENAI_COMPATIBLE_PRESET_IDS,
  OPENAI_COMPATIBLE_PRESETS,
  PROVIDER_MODEL_CATALOG_MAX,
  checkOpenAICompatibleBaseUrl,
  listOpenAICompatiblePresets,
  providerListModelsInputSchema,
  providerListModelsResultSchema,
  providerModelOptionSchema,
  providerNameSchema,
  providerPersistFieldNameSchema,
  providerPersistInputSchema,
} from "../provider.js";

const validModel = {
  modelId: "anthropic/claude-sonnet-4.5",
  displayName: "Anthropic: Claude Sonnet 4.5",
  providerId: "anthropic",
  contextLength: 200_000,
  pricingInputPerMillion: "3",
  pricingOutputPerMillion: "15",
};

describe("provider model catalogue schemas", () => {
  it("accepts renderer-safe metadata", () => {
    expect(providerModelOptionSchema.safeParse(validModel).success).toBe(true);
    expect(
      providerListModelsResultSchema.safeParse({ models: [validModel] }).success,
    ).toBe(true);
  });

  it("rejects unknown fields and negative prices", () => {
    expect(
      providerModelOptionSchema.safeParse({ ...validModel, raw: "nope" }).success,
    ).toBe(false);
    expect(
      providerModelOptionSchema.safeParse({
        ...validModel,
        pricingInputPerMillion: "-1",
      }).success,
    ).toBe(false);
  });

  it("carries per-1M prices as exact decimal text, never a float", () => {
    expect(providerModelOptionSchema.safeParse({ ...validModel, pricingInputPerMillion: "0.14375" }).success).toBe(true);
    // A number, an exponent and a padded zero are not the canonical text.
    for (const bad of [0.14375, "1.4375e-1", "0.5750", "00.5", ""]) {
      expect(providerModelOptionSchema.safeParse({ ...validModel, pricingInputPerMillion: bad }).success).toBe(false);
    }
  });

  it("enforces the catalogue bound", () => {
    expect(
      providerListModelsResultSchema.safeParse({
        models: Array.from(
          { length: PROVIDER_MODEL_CATALOG_MAX + 1 },
          (_, index) => ({ ...validModel, modelId: `provider/model-${index}` }),
        ),
      }).success,
    ).toBe(false);
  });
});

describe("OpenAI-compatible provider contract", () => {
  const base = { provider: "openai-compatible", model: "gpt-5" } as const;

  it("is a third provider name, before the direct Anthropic and Gemini keys", () => {
    expect(providerNameSchema.options).toEqual(["openrouter", "vexcloud", "openai-compatible", "anthropic", "gemini"]);
  });

  it("lists every preset once, in setup order, with a name and a key rule", () => {
    const presets = listOpenAICompatiblePresets();
    expect(presets.map((p) => p.id)).toEqual([...OPENAI_COMPATIBLE_PRESET_IDS]);
    for (const preset of presets) {
      expect(preset.displayName.length).toBeGreaterThan(0);
      if (preset.id === "custom") expect(preset.baseUrl).toBeNull();
      else expect(checkOpenAICompatibleBaseUrl(preset.baseUrl ?? "").ok).toBe(true);
    }
    expect(OPENAI_COMPATIBLE_PRESETS.ollama.local).toBe(true);
    expect(OPENAI_COMPATIBLE_PRESETS.openai.keyRequirement).toBe("required");
  });

  it("accepts a hosted preset with a key and no address", () => {
    const parsed = providerPersistInputSchema.safeParse({ ...base, preset: "openai", apiKey: "sk-test" });
    expect(parsed.success).toBe(true);
  });

  it("accepts a keep-key save (no apiKey) and a context window for an unknown model", () => {
    expect(
      providerPersistInputSchema.safeParse({ ...base, preset: "ollama", model: "qwen3:8b", contextWindow: 32_768 })
        .success,
    ).toBe(true);
  });

  it("requires an address for Custom and refuses one for every fixed preset", () => {
    expect(providerPersistInputSchema.safeParse({ ...base, preset: "custom" }).success).toBe(false);
    expect(
      providerPersistInputSchema.safeParse({ ...base, preset: "custom", baseUrl: "https://llm.example.com/v1" })
        .success,
    ).toBe(true);
    // A hosted vendor's key must never follow an address the form changed.
    expect(
      providerPersistInputSchema.safeParse({ ...base, preset: "openai", baseUrl: "https://evil.example/v1" })
        .success,
    ).toBe(false);
  });

  it("applies the custom address rule and never echoes the address", () => {
    const secretish = "http://localhost@evil.example/v1";
    const parsed = providerPersistInputSchema.safeParse({ ...base, preset: "custom", baseUrl: secretish });
    expect(parsed.success).toBe(false);
    expect(JSON.stringify(parsed.error?.issues)).not.toContain("evil.example");
    for (const bad of [
      "http://localhost.evil.com/v1",
      "http://127.1:8080/v1",
      "http://localhost./v1",
      "http://example.com/v1",
      "https://user:pass@example.com/v1",
      "https://example.com/v1?key=x",
      "ftp://example.com",
      "",
    ]) {
      expect(checkOpenAICompatibleBaseUrl(bad).ok, bad).toBe(false);
    }
    expect(checkOpenAICompatibleBaseUrl("http://localhost:11434/v1/")).toEqual({
      ok: true,
      url: "http://localhost:11434/v1",
      loopback: true,
    });
    expect(checkOpenAICompatibleBaseUrl("http://127.0.0.1:1234/v1").ok).toBe(true);
    expect(checkOpenAICompatibleBaseUrl("https://llm.example.com/v1").ok).toBe(true);
  });

  it("bounds the context window and refuses unknown fields", () => {
    for (const contextWindow of [999, 2_000_001, 1.5]) {
      expect(
        providerPersistInputSchema.safeParse({ ...base, preset: "ollama", contextWindow }).success,
      ).toBe(false);
    }
    expect(
      providerPersistInputSchema.safeParse({ ...base, preset: "openai", endpointTag: "anthropic" }).success,
    ).toBe(false);
    expect(providerPersistInputSchema.safeParse({ ...base, preset: "anthropic" }).success).toBe(false);
  });

  it("the hosted catalogue channel never lists the user's own provider", () => {
    expect(providerListModelsInputSchema.safeParse({ provider: "vexcloud" }).success).toBe(true);
    expect(providerListModelsInputSchema.safeParse({ provider: "openai-compatible" }).success).toBe(false);
  });

  it("reports the preset's vault key and the new env names as written fields", () => {
    for (const name of [...Object.values(OPENAI_COMPATIBLE_KEY_NAMES), "AGENT_PROVIDER_PRESET", "AGENT_BASE_URL", "AGENT_MODEL_CONTEXT_WINDOW"]) {
      expect(providerPersistFieldNameSchema.safeParse(name).success, name).toBe(true);
    }
  });
});
