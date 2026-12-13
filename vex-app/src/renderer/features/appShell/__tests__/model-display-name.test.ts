/**
 * The model's names for display: the routing prefix's trim, and the Lighter
 * desk chip's short name without its maker's lead (owner decision,
 * 2026-12-13). Pure rules, row by row.
 */

import { describe, expect, it } from "vitest";
import { modelDisplayName, modelShortName } from "../SessionComposer/model-display-name.js";

describe("modelDisplayName", () => {
  it("cuts the first routing segment only, and keeps a variant suffix", () => {
    expect(modelDisplayName("deepseek/deepseek-v4-pro")).toBe("deepseek-v4-pro");
    expect(modelDisplayName("meta/llama-5:free")).toBe("llama-5:free");
    expect(modelDisplayName("gpt-5.2")).toBe("gpt-5.2");
  });
});

describe("modelShortName (the desk's chip)", () => {
  it("cuts the maker's lead the mark beside it already says", () => {
    expect(modelShortName("DeepSeek: DeepSeek V4.1 Flash")).toBe("DeepSeek V4.1 Flash");
    expect(modelShortName("Anthropic: Claude Sonnet 5.5")).toBe("Claude Sonnet 5.5");
    expect(modelShortName("Meta Llama: Llama 5 70B Instruct")).toBe("Llama 5 70B Instruct");
  });

  it("leaves a name with no maker's lead as it is", () => {
    expect(modelShortName("GPT-5.2")).toBe("GPT-5.2");
    expect(modelShortName("Claude Haiku 5.5")).toBe("Claude Haiku 5.5");
  });

  it("trims an id-like name as the routing prefix's trim does, never cutting at a variant's colon", () => {
    expect(modelShortName("openai/gpt-5.2")).toBe("gpt-5.2");
    expect(modelShortName("meta/llama-5:free")).toBe("llama-5:free");
  });

  it("keeps a colon that is part of a longer title, not a maker's lead", () => {
    // More than three words before the colon: a title, not a maker.
    expect(modelShortName("The Big Research Lab Model: Preview")).toBe("The Big Research Lab Model: Preview");
    // Nothing after the colon: nothing to keep in its place.
    expect(modelShortName("DeepSeek:")).toBe("DeepSeek:");
  });
});
