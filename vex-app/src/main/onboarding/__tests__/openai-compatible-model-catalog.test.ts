/**
 * The user's own endpoint's model list, against a real local HTTP server
 * serving `/models`, joined with the bundled models.dev table.
 */

import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getOpenAICompatiblePreset } from "@vex-agent/inference/openai-compatible/presets.js";
import { providerListOpenAICompatibleModelsResultSchema } from "@shared/schemas/provider.js";
import {
  loadOpenAICompatibleModelCatalog,
  modelIdsFromWire,
} from "../openai-compatible-model-catalog.js";

let server: ReturnType<typeof createServer>;
let baseUrl = "";
let paths: string[] = [];
let auth: (string | null)[] = [];
let answer: (res: ServerResponse) => void = () => undefined;

beforeEach(async () => {
  paths = [];
  auth = [];
  server = createServer((req, res) => {
    paths.push(req.url ?? "");
    auth.push(req.headers.authorization ?? null);
    req.resume();
    req.on("end", () => answer(res));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
});

afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

function json(status: number, body: unknown): (res: ServerResponse) => void {
  return (res) => {
    res.writeHead(status, { "content-type": "application/json", connection: "close" });
    res.end(JSON.stringify(body));
  };
}

const groq = getOpenAICompatiblePreset("groq");
const ollama = getOpenAICompatiblePreset("ollama");

describe("loadOpenAICompatibleModelCatalog", () => {
  it("joins the endpoint's ids with the table and drops models that cannot call tools", async () => {
    answer = json(200, {
      object: "list",
      data: [
        { id: "allam-2-7b" },
        { id: "llama-3.3-70b-versatile" },
        { id: "brand-new-model" },
        { id: "openai/gpt-oss-120b" },
        { id: "meta-llama/llama-prompt-guard-2-22m" },
      ],
    });
    const result = await loadOpenAICompatibleModelCatalog({ preset: groq, baseUrl, apiKey: "gsk-x" });
    expect(providerListOpenAICompatibleModelsResultSchema.safeParse(result).success).toBe(true);
    expect(paths).toEqual(["/v1/models"]);
    expect(auth).toEqual(["Bearer gsk-x"]);
    expect(result.source).toBe("endpoint");
    expect(result.priceTableDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    // Suggestions first, then alphabetical; the two no-tools models are gone.
    expect(result.models.map((m) => m.modelId)).toEqual([
      "openai/gpt-oss-120b",
      "llama-3.3-70b-versatile",
      "brand-new-model",
    ]);
    expect(result.models[1]).toEqual({
      modelId: "llama-3.3-70b-versatile",
      contextLength: 131_072,
      maxOutputTokens: 32_768,
      pricingInputPerMillion: "0.59",
      pricingOutputPerMillion: "0.79",
      toolSupport: "supported",
    });
    // Unknown to the table: no window, no price, tool support unknown.
    expect(result.models[2]).toEqual({
      modelId: "brand-new-model",
      contextLength: null,
      maxOutputTokens: null,
      pricingInputPerMillion: null,
      pricingOutputPerMillion: null,
      toolSupport: "unknown",
    });
  });

  it("marks every local model as unknown", async () => {
    answer = json(200, { data: [{ id: "qwen3:8b" }, { id: "llama3.1:8b" }] });
    const result = await loadOpenAICompatibleModelCatalog({ preset: ollama, baseUrl, apiKey: null });
    expect(auth).toEqual([null]);
    expect(result.models.every((m) => m.toolSupport === "unknown" && m.contextLength === null)).toBe(true);
  });

  it("falls back to the preset's suggestions when the endpoint has no model list", async () => {
    answer = json(404, { error: { message: "not found" } });
    const result = await loadOpenAICompatibleModelCatalog({ preset: ollama, baseUrl, apiKey: null });
    expect(result.source).toBe("suggested");
    expect(result.models.map((m) => m.modelId)).toEqual([...ollama.suggestedModels]);
  });

  it("throws a named error on a rejected key, sent once", async () => {
    answer = json(401, { error: { message: "invalid key gsk-x" } });
    await expect(loadOpenAICompatibleModelCatalog({ preset: groq, baseUrl, apiKey: "gsk-x" })).rejects.toThrow();
    expect(paths).toHaveLength(1);
  });
});

describe("modelIdsFromWire", () => {
  it("trims, bounds, de-duplicates and drops non-text ids", () => {
    expect(
      modelIdsFromWire({
        data: [{ id: " a " }, { id: "a" }, { id: "" }, { id: 7 }, { id: "x".repeat(201) }, { id: "has space" }, null, { id: "b" }],
      }),
    ).toEqual(["a", "b"]);
    expect(modelIdsFromWire([{ id: "bare" }])).toEqual(["bare"]);
    expect(modelIdsFromWire("nope")).toEqual([]);
  });
});
