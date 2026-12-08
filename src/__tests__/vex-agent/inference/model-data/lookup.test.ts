/**
 * The bundled models.dev snapshot and its lookup: dated, ids and numbers
 * only, vendor-scoped, and a half price is no price.
 */

import { describe, expect, it } from "vitest";

import {
  lookupModel,
  priceTableDate,
  type ModelsDevSnapshot,
} from "@vex-agent/inference/model-data/lookup.js";
import { MODELS_DEV_SNAPSHOT } from "@vex-agent/inference/model-data/models-dev-snapshot.generated.js";
import { listOpenAICompatiblePresets } from "@vex-agent/inference/openai-compatible/presets.js";

const ROW = {
  contextWindow: 128_000,
  maxOutputTokens: 8_192,
  inputPerM: 0.5,
  outputPerM: 1.5,
  cacheReadPerM: 0.1,
  cacheWritePerM: null,
  supportsTools: true,
  supportsReasoning: false,
};

const SNAPSHOT: ModelsDevSnapshot = {
  takenOn: "2026-01-02",
  vendors: {
    groq: {
      "priced-model": ROW,
      "half-priced": { ...ROW, outputPerM: null },
    },
  },
};

describe("models.dev lookup", () => {
  it("returns window, price and flags for a known model under its preset's vendor", () => {
    expect(lookupModel("groq", "priced-model", SNAPSHOT)).toEqual({
      contextWindow: 128_000,
      maxOutputTokens: 8_192,
      price: { currency: "USD", inputPerM: 0.5, outputPerM: 1.5, cacheReadPerM: 0.1, cacheWritePerM: null, reasoningPerM: null },
      supportsTools: true,
      supportsReasoning: false,
    });
  });

  it("a half price is no price", () => {
    expect(lookupModel("groq", "half-priced", SNAPSHOT)?.price).toBeNull();
  });

  it("knows nothing for an unknown model, another vendor's model, or a local or custom preset", () => {
    expect(lookupModel("groq", "nope", SNAPSHOT)).toBeNull();
    expect(lookupModel("openai", "priced-model", SNAPSHOT)).toBeNull();
    for (const preset of ["ollama", "lmstudio", "custom", "__proto__", "constructor"]) {
      expect(lookupModel(preset, "priced-model", SNAPSHOT)).toBeNull();
    }
    expect(lookupModel("groq", "__proto__", SNAPSHOT)).toBeNull();
  });

  it("the bundled table is dated and holds ids, numbers and flags only", () => {
    expect(priceTableDate()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    for (const table of Object.values(MODELS_DEV_SNAPSHOT.vendors)) {
      for (const [id, row] of Object.entries(table)) {
        expect(id).toMatch(/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/);
        for (const value of Object.values(row)) {
          expect(value === null || typeof value === "number" || typeof value === "boolean").toBe(true);
        }
      }
    }
  });

  it("every hosted preset's suggested model is in the bundled table", () => {
    for (const preset of listOpenAICompatiblePresets()) {
      if (preset.local || preset.baseUrl === null) continue;
      for (const model of preset.suggestedModels) {
        expect(lookupModel(preset.id, model), `${preset.id}/${model}`).not.toBeNull();
      }
    }
  });
});
