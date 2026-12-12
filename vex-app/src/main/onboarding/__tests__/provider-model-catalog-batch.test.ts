/**
 * OpenRouter's `:batch` variants (`openai/gpt-6.3-astra:batch`) are served
 * only through its Batch API: the raw `/models` row lists
 * `endpoints: ["/api/v1/batches"]` (read on the public catalogue,
 * 2026-12-12). They cannot answer a streamed chat turn with tools, so the
 * catalogue (the picker's list, the setup step's list and the pick check's
 * list) leaves them out. The row's own `endpoints` decides; without it the
 * `:batch` suffix does. Fake responses only; no request leaves the test.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  __resetProviderModelCatalogForTests,
  isBatchOnlyModel,
  loadProviderModelCatalog,
} from "../provider-model-catalog.js";

const CHAT_ENDPOINTS = ["/api/v1/chat/completions", "/api/v1/completions", "/api/v1/messages", "/api/v1/responses"];

/** A raw `/models` row the SDK's schema accepts, with OpenRouter's `endpoints` list. */
function rawRow(id: string, endpoints: readonly string[] | undefined) {
  return {
    id,
    name: id,
    canonical_slug: id,
    context_length: 1_050_000,
    created: 1_796_996_550,
    default_parameters: null,
    links: { details: `https://openrouter.ai/${id}` },
    per_request_limits: null,
    pricing: { prompt: "0.000004", completion: "0.00002" },
    supported_parameters: ["tools", "tool_choice"],
    supported_voices: null,
    top_provider: { is_moderated: true },
    architecture: { input_modalities: ["text"], modality: "text->text", output_modalities: ["text"] },
    ...(endpoints === undefined ? {} : { endpoints }),
  };
}

function fetcherReturning(data: readonly unknown[]) {
  return vi.fn().mockResolvedValue(
    new Response(JSON.stringify({ links: { next: null }, total_count: data.length, data }), {
      status: 200,
      headers: { "content-type": "application/json" },
    }),
  );
}

beforeEach(() => __resetProviderModelCatalogForTests());

describe("OpenRouter's batch-only variants", () => {
  it("leaves out a row whose endpoints are the Batch API alone, and keeps its chat sibling", async () => {
    const fetcher = fetcherReturning([
      rawRow("openai/gpt-6.3-astra", CHAT_ENDPOINTS),
      rawRow("openai/gpt-6.3-astra:batch", ["/api/v1/batches"]),
      rawRow("google/gemini-4-neon:batch", ["/api/v1/batches"]),
      rawRow("deepseek/deepseek-v4.1-flash:free", CHAT_ENDPOINTS),
    ]);
    const result = await loadProviderModelCatalog({ fetcher });
    expect(result.models.map((row) => row.modelId).sort()).toEqual([
      "deepseek/deepseek-v4.1-flash:free",
      "openai/gpt-6.3-astra",
    ]);
  });

  it("the row's endpoints decide over its name: a `:batch` id that lists chat stays", async () => {
    const fetcher = fetcherReturning([rawRow("vendor/odd:batch", CHAT_ENDPOINTS)]);
    const result = await loadProviderModelCatalog({ fetcher });
    expect(result.models.map((row) => row.modelId)).toEqual(["vendor/odd:batch"]);
  });

  it("without an endpoints list the `:batch` suffix decides", async () => {
    const fetcher = fetcherReturning([rawRow("openai/gpt-6.3-astra", undefined), rawRow("openai/gpt-6.3-astra:batch", undefined)]);
    const result = await loadProviderModelCatalog({ fetcher });
    expect(result.models.map((row) => row.modelId)).toEqual(["openai/gpt-6.3-astra"]);
  });

  it("the rule alone", () => {
    expect(isBatchOnlyModel("a/b:batch", { servesChat: false })).toBe(true);
    expect(isBatchOnlyModel("a/b", { servesChat: false })).toBe(true);
    expect(isBatchOnlyModel("a/b:batch", { servesChat: true })).toBe(false);
    expect(isBatchOnlyModel("a/b:batch", undefined)).toBe(true);
    expect(isBatchOnlyModel("a/b:free", {})).toBe(false);
  });
});
