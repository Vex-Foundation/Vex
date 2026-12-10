import { describe, expect, it } from "vitest";
import {
  modelOptionDtoSchema,
  modelsListAvailableInputSchema,
  modelsListAvailableResultSchema,
  modelsListSourceSchema,
  missionModelPickSchema,
  sameModelSource,
  sessionModelPickSchema,
} from "../models.js";

describe("models schemas", () => {
  it("modelsListSourceSchema accepts catalogue, env-derived and unconfigured sources", () => {
    expect(modelsListSourceSchema.safeParse("catalog").success).toBe(true);
    expect(modelsListSourceSchema.safeParse("global_default").success).toBe(true);
    expect(modelsListSourceSchema.safeParse("unconfigured").success).toBe(true);
  });

  it("modelsListSourceSchema rejects direct OpenRouter catalogue source", () => {
    expect(modelsListSourceSchema.safeParse("openrouter").success).toBe(false);
  });

  it("modelOptionDtoSchema allows nullable pricing, context metadata, and reasoning", () => {
    const parsed = modelOptionDtoSchema.safeParse({
      providerId: "openrouter",
      modelId: "anthropic/claude-opus-4.7",
      displayName: "Claude Opus 4.7",
      brand: "openrouter",
      contextLength: null,
      pricingInputPerMillion: null,
      pricingOutputPerMillion: null,
      reasoning: null,
      isDefault: true,
    });
    expect(parsed.success).toBe(true);
  });

  it("modelOptionDtoSchema requires the reasoning key (no implicit omission)", () => {
    const parsed = modelOptionDtoSchema.safeParse({
      providerId: "openrouter",
      modelId: "anthropic/claude-opus-4.7",
      displayName: "Claude Opus 4.7",
      brand: "openrouter",
      contextLength: null,
      pricingInputPerMillion: null,
      pricingOutputPerMillion: null,
    });
    expect(parsed.success).toBe(false);
  });

  it("modelOptionDtoSchema accepts a normalized non-null reasoning capability", () => {
    const parsed = modelOptionDtoSchema.safeParse({
      providerId: "openrouter",
      modelId: "anthropic/claude-opus-4.7",
      displayName: "Claude Opus 4.7",
      brand: "openrouter",
      contextLength: null,
      pricingInputPerMillion: null,
      pricingOutputPerMillion: null,
      reasoning: {
        supportedEfforts: ["high", "medium", "low", "none"],
        defaultEffort: "medium",
        defaultEnabled: true,
        mandatory: false,
      },
      isDefault: true,
    });
    expect(parsed.success).toBe(true);
  });

  it("modelsListAvailableInputSchema accepts an empty object", () => {
    expect(modelsListAvailableInputSchema.safeParse({}).success).toBe(true);
  });

  it("modelsListAvailableResultSchema accepts unconfigured shape", () => {
    expect(
      modelsListAvailableResultSchema.safeParse({
        source: "unconfigured",
        models: [],
        fetchedAt: null,
      }).success,
    ).toBe(true);
  });

  it("modelsListAvailableResultSchema accepts a single env-derived option", () => {
    expect(
      modelsListAvailableResultSchema.safeParse({
        source: "global_default",
        models: [
          {
            providerId: "openrouter",
            modelId: "anthropic/claude-opus-4.7",
            displayName: "anthropic/claude-opus-4.7",
            brand: "openrouter",
            contextLength: null,
            pricingInputPerMillion: null,
            pricingOutputPerMillion: null,
            reasoning: null,
            isDefault: true,
          },
        ],
        fetchedAt: null,
      }).success,
    ).toBe(true);
  });

  describe("a chat's pick and its source", () => {
    it("an old pick without a source still parses and means the default", () => {
      const parsed = sessionModelPickSchema.safeParse({ provider: "openrouter", modelId: "openai/gpt-5" });
      expect(parsed.success).toBe(true);
      expect(parsed.success && parsed.data.source).toBeUndefined();
    });

    it("a pick may name a saved key by its id, or Vex Inference", () => {
      expect(
        sessionModelPickSchema.safeParse({
          provider: "openai-compatible",
          modelId: "llama-3.3-70b-versatile",
          source: { kind: "key", keyId: "k_0123456789abcdef" },
        }).success,
      ).toBe(true);
      expect(
        sessionModelPickSchema.safeParse({ provider: "vexcloud", modelId: "openai/gpt-5", source: { kind: "vex" } })
          .success,
      ).toBe(true);
    });

    it("refuses a malformed key id or an unknown source kind", () => {
      for (const source of [
        { kind: "key", keyId: "" },
        { kind: "key", keyId: "has space" },
        { kind: "key", keyId: "x".repeat(65) },
        { kind: "key" },
        { kind: "default" },
        { kind: "vex", keyId: "k_1" },
      ]) {
        expect(sessionModelPickSchema.safeParse({ provider: "openrouter", modelId: "openai/gpt-5", source }).success).toBe(
          false,
        );
      }
    });

    it("a mission's model never carries a source", () => {
      expect(missionModelPickSchema.safeParse({ provider: "openrouter", modelId: "openai/gpt-5" }).success).toBe(true);
      expect(
        missionModelPickSchema.safeParse({
          provider: "openrouter",
          modelId: "openai/gpt-5",
          source: { kind: "key", keyId: "k_1" },
        }).success,
      ).toBe(false);
    });

    it("the list may be asked for one source", () => {
      expect(modelsListAvailableInputSchema.safeParse({}).success).toBe(true);
      expect(modelsListAvailableInputSchema.safeParse({ source: { kind: "vex" } }).success).toBe(true);
      expect(modelsListAvailableInputSchema.safeParse({ source: { kind: "key", keyId: "k_1" } }).success).toBe(true);
      expect(modelsListAvailableInputSchema.safeParse({ source: { kind: "other" } }).success).toBe(false);
    });

    it("sameModelSource compares by kind and key id", () => {
      expect(sameModelSource(undefined, null)).toBe(true);
      expect(sameModelSource({ kind: "vex" }, { kind: "vex" })).toBe(true);
      expect(sameModelSource({ kind: "key", keyId: "a" }, { kind: "key", keyId: "a" })).toBe(true);
      expect(sameModelSource({ kind: "key", keyId: "a" }, { kind: "key", keyId: "b" })).toBe(false);
      expect(sameModelSource({ kind: "key", keyId: "a" }, { kind: "vex" })).toBe(false);
      expect(sameModelSource({ kind: "vex" }, undefined)).toBe(false);
    });
  });
});
