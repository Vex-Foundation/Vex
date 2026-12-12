/**
 * The picker's curated short list of a huge source, and the OpenRouter
 * key's makers line: the pure rules, row by row.
 */

import { describe, expect, it } from "vitest";
import type { ModelOptionDto } from "@shared/schemas/models.js";
import {
  CUT_ABOVE,
  SHORT_MAX,
  compareTop,
  defaultFirst,
  isCut,
  makerOf,
  makersLine,
  qualifies,
  shortList,
  topModels,
  versionOf,
} from "../SessionComposer/model-short-list.js";

function row(modelId: string, out: string | null = "10", over: Partial<ModelOptionDto> = {}): ModelOptionDto {
  const slash = modelId.indexOf("/");
  return {
    providerId: "openrouter",
    modelId,
    displayName: modelId,
    brand: slash > 0 ? modelId.slice(0, slash) : "openrouter",
    contextLength: 128_000,
    pricingInputPerMillion: out === null ? null : "1",
    pricingOutputPerMillion: out,
    reasoning: null,
    isDefault: false,
    ...over,
  };
}

/** Filler rows of a minor maker, to push a list past the cut. */
function filler(count: number): ModelOptionDto[] {
  return Array.from({ length: count }, (_, i) => row(`smallco/small-model-${String(i + 1)}x`, "0.5"));
}

describe("model-short-list: the cut", () => {
  it("cuts only a source of more than 30 rows; below, every row, the default first", () => {
    expect(CUT_ABOVE).toBe(30);
    expect(isCut(30)).toBe(false);
    expect(isCut(31)).toBe(true);
    const thirteen = Array.from({ length: 13 }, (_, i) => row(`claude-model-${String(i)}`, "5", { brand: "anthropic" }));
    const withDefault = thirteen.map((r, i) => (i === 4 ? { ...r, isDefault: true } : r));
    const shown = shortList(withDefault, () => false);
    expect(shown).toHaveLength(13);
    expect(shown[0]?.modelId).toBe("claude-model-4");
  });

  it("a huge source shows its default, the picked row, then one top model per major maker in order, ten at most", () => {
    const rows = [
      ...filler(40),
      row("deepseek/deepseek-v4.1-flash", "0.4", { isDefault: true }),
      row("mistralai/mistral-large-4", "6"),
      row("meta-llama/llama-4-maverick", "0.6"),
      row("qwen/qwen4-max", "6"),
      row("deepseek/deepseek-v4.1", "2"),
      row("x-ai/grok-5", "15"),
      row("google/gemini-4-pro", "12"),
      row("openai/gpt-6.3", "20"),
      row("anthropic/claude-opus-5-5", "25"),
      row("anthropic/claude-sonnet-5-5", "15"),
      row("smallco/picked-one", "1"),
    ];
    const shown = shortList(rows, (r) => r.modelId === "smallco/picked-one").map((r) => r.modelId);
    expect(shown).toEqual([
      "deepseek/deepseek-v4.1-flash",
      "smallco/picked-one",
      "anthropic/claude-opus-5-5",
      "openai/gpt-6.3",
      "google/gemini-4-pro",
      "x-ai/grok-5",
      "deepseek/deepseek-v4.1",
      "qwen/qwen4-max",
      "meta-llama/llama-4-maverick",
      "mistralai/mistral-large-4",
    ]);
    expect(shown).toHaveLength(SHORT_MAX);
  });

  it("a maker with no row that qualifies is skipped, and the picked default is not listed twice", () => {
    const rows = [...filler(31), row("openai/gpt-6.3", "20", { isDefault: true }), row("anthropic/claude-opus-5-5:free", "0")];
    expect(shortList(rows, (r) => r.modelId === "openai/gpt-6.3").map((r) => r.modelId)).toEqual(["openai/gpt-6.3"]);
  });

  it("keeps the list's default first when nothing is cut", () => {
    expect(defaultFirst([row("a/x"), row("a/y", "1", { isDefault: true })]).map((r) => r.modelId)).toEqual(["a/y", "a/x"]);
  });
});

describe("model-short-list: what may stand as a maker's top model", () => {
  it("leaves out free, variant, image, audio, preview, beta, latest and dated rows", () => {
    expect(qualifies(row("openai/gpt-6.3"))).toBe(true);
    for (const out of [
      row("deepseek/deepseek-v4.1-flash:free", "0"),
      row("openai/gpt-6.3:thinking"),
      row("openai/gpt-6.3", "0"),
      row("openai/gpt-6.3", null),
      row("google/gemini-nano-banana-3", "30", { textChat: false }),
      row("openai/gpt-image-2"),
      row("openai/gpt-audio-2"),
      row("openai/gpt-6-realtime"),
      row("google/gemini-4-pro-preview"),
      row("x-ai/grok-5-beta"),
      row("anthropic/claude-sonnet-latest"),
      row("openai/gpt-4o-2024-08-06"),
      row("anthropic/claude-3-5-sonnet-20241022"),
      row("deepseek/deepseek-r1-0528"),
      row("mistralai/mistral-large-2411"),
    ]) {
      expect([out.modelId, qualifies(out)]).toEqual([out.modelId, false]);
    }
    // The catalogue's word decides over the name; unsaid, the name is enough.
    expect(qualifies(row("openai/gpt-6.3", "20", { textChat: true }))).toBe(true);
  });

  it("reads a version from the id, never a size", () => {
    expect(versionOf(row("anthropic/claude-opus-5-5"))).toEqual([5, 5]);
    expect(versionOf(row("openai/gpt-6.2-astra"))).toEqual([6, 2]);
    expect(versionOf(row("deepseek/deepseek-v4.1-flash"))).toEqual([4, 1]);
    expect(versionOf(row("qwen/qwen3-235b-a22b"))).toEqual([3]);
    expect(versionOf(row("meta-llama/llama-3.1-8b"))).toEqual([3, 1]);
    expect(versionOf(row("openai/gpt-oss-120b"))).toEqual([]);
    expect(versionOf(row("openai/o4-mini"))).toEqual([4]);
  });

  it("ranks the highest version, then a flagship over mini, flash, nano or lite, then the dearer output", () => {
    const top = topModels([
      row("openai/gpt-6.2", "30"),
      row("openai/gpt-6.3-mini", "2"),
      row("openai/gpt-6.3", "20"),
      row("openai/gpt-oss-120b", "1"),
      row("google/gemini-4-flash", "3"),
      row("google/gemini-4-pro", "12"),
      row("anthropic/claude-haiku-5-5", "5"),
      row("anthropic/claude-opus-5-5", "25"),
      row("anthropic/claude-sonnet-5-5", "15"),
    ]);
    expect(top.get("openai")?.modelId).toBe("openai/gpt-6.3");
    expect(top.get("google")?.modelId).toBe("google/gemini-4-pro");
    expect(top.get("anthropic")?.modelId).toBe("anthropic/claude-opus-5-5");
    expect(compareTop(row("a/m-5"), row("a/m-4"))).toBeLessThan(0);
  });

  it("names a row's maker from its id, aliases folded, else from its brand", () => {
    expect(makerOf(row("meta-llama/llama-4"))).toBe("meta");
    expect(makerOf(row("x-ai/grok-5"))).toBe("xai");
    expect(makerOf(row("mistralai/mistral-large-4"))).toBe("mistral");
    expect(makerOf(row("claude-opus-5-5", "25", { brand: "anthropic" }))).toBe("anthropic");
  });
});

describe("model-short-list: the OpenRouter key's makers line", () => {
  it("names at most four makers, OpenAI, Anthropic, Google and Meta first, then and more", () => {
    const rows = [row("qwen/qwen4-max"), row("meta-llama/llama-4"), row("google/gemini-4-pro"), row("openai/gpt-6.3"), row("smallco/x")];
    expect(makersLine(rows)).toBe("Includes OpenAI, Google, Meta, Qwen and more");
    expect(makersLine([...rows, row("anthropic/claude-opus-5-5")])).toBe("Includes OpenAI, Anthropic, Google, Meta and more");
  });

  it("without more makers left out, no and more; without a list, every maker's models", () => {
    expect(makersLine([row("openai/gpt-6.3"), row("google/gemini-4-pro")])).toBe("Includes OpenAI and Google");
    expect(makersLine([row("qwen/qwen4-max")])).toBe("Includes Qwen");
    expect(makersLine(null)).toBe("Every maker's models");
    expect(makersLine([])).toBe("Every maker's models");
  });
});
