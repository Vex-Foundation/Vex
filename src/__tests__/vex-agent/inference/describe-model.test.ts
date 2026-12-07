/**
 * `describeModel`: the provider-neutral model read on the provider contract.
 *
 * Pins that `OpenRouterProvider` fills `ModelInfo` from its `/models`
 * catalogue as the catalogue states it: window, output cap, price, tool and
 * reasoning support, with every unreported field `null` (never a zero price
 * or a `false` that would read as a real answer), and that a missing model or
 * an unreachable catalogue is `null` rather than a throw.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

const listMock = vi.fn();

vi.mock("@openrouter/sdk", () => ({
  OpenRouter: class {
    readonly models = { list: listMock };
    readonly chat = {};
    readonly credits = {};
    readonly apiKeys = {};
    constructor(_opts: unknown) {}
  },
}));

const loggerMock = vi.hoisted(() => ({
  error: vi.fn(),
  warn: vi.fn(),
  info: vi.fn(),
  debug: vi.fn(),
  child: vi.fn(),
}));
vi.mock("@utils/logger.js", () => ({
  default: loggerMock,
  logger: loggerMock,
  createChildLogger: () => loggerMock,
}));

const { OpenRouterProvider } = await import("../../../vex-agent/inference/openrouter.js");
const { modelInfoFromCatalogRow } = await import(
  "../../../vex-agent/inference/openrouter/model-catalog.js"
);

const MODEL_ID = "test/model";

function catalogPages(rows: ReadonlyArray<Record<string, unknown>>) {
  const page = { result: { data: rows } };
  return {
    ...page,
    next: () => null,
    [Symbol.asyncIterator]: async function* () {
      yield page;
    },
  };
}

describe("OpenRouterProvider.describeModel", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    listMock.mockReset();
    loggerMock.warn.mockReset();
    for (const key of Object.keys(process.env)) {
      if (key.startsWith("AGENT_") || key.startsWith("OPENROUTER_")) {
        delete process.env[key];
      }
    }
    process.env.OPENROUTER_API_KEY = "sk-or-test";
    process.env.AGENT_MODEL = MODEL_ID;
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it("reports window, output cap, price, tools and reasoning from the catalogue row", async () => {
    listMock.mockResolvedValue(
      catalogPages([
        {
          id: "other/model",
          contextLength: 8_000,
          pricing: { prompt: "1", completion: "1" },
        },
        {
          id: MODEL_ID,
          contextLength: 200_000,
          topProvider: { maxCompletionTokens: 64_000 },
          pricing: {
            prompt: "0.000003",
            completion: "0.000015",
            inputCacheRead: "0.0000003",
            inputCacheWrite: "0.00000375",
          },
          supportedParameters: ["tools", "tool_choice", "reasoning", "max_tokens"],
        },
      ]),
    );
    const provider = new OpenRouterProvider();

    const info = await provider.describeModel(MODEL_ID);

    expect(info).not.toBeNull();
    expect(info?.model).toBe(MODEL_ID);
    expect(info?.contextWindow).toBe(200_000);
    expect(info?.maxOutputTokens).toBe(64_000);
    expect(info?.supportsTools).toBe(true);
    expect(info?.supportsReasoning).toBe(true);
    expect(info?.price?.currency).toBe("USD");
    expect(info?.price?.inputPerM).toBeCloseTo(3, 9);
    expect(info?.price?.outputPerM).toBeCloseTo(15, 9);
    expect(info?.price?.cacheReadPerM).toBeCloseTo(0.3, 9);
    expect(info?.price?.cacheWritePerM).toBeCloseTo(3.75, 9);
    expect(info?.price?.reasoningPerM).toBeNull();
  });

  it("is not clamped by the operator's AGENT_CONTEXT_LIMIT", async () => {
    process.env.AGENT_CONTEXT_LIMIT = "64000";
    listMock.mockResolvedValue(
      catalogPages([{ id: MODEL_ID, contextLength: 1_000_000, pricing: { prompt: "0", completion: "0" } }]),
    );
    const provider = new OpenRouterProvider();

    const info = await provider.describeModel(MODEL_ID);

    expect(info?.contextWindow).toBe(1_000_000);
  });

  it("describes a model other than AGENT_MODEL", async () => {
    listMock.mockResolvedValue(
      catalogPages([
        { id: MODEL_ID, contextLength: 100_000 },
        { id: "vendor/other", contextLength: 32_768, supportedParameters: ["max_tokens"] },
      ]),
    );
    const provider = new OpenRouterProvider();

    const info = await provider.describeModel("vendor/other");

    expect(info?.model).toBe("vendor/other");
    expect(info?.contextWindow).toBe(32_768);
    expect(info?.supportsTools).toBe(false);
    expect(info?.supportsReasoning).toBe(false);
  });

  it("is null when the catalogue does not list the model", async () => {
    listMock.mockResolvedValue(catalogPages([{ id: "vendor/other" }]));
    const provider = new OpenRouterProvider();

    await expect(provider.describeModel(MODEL_ID)).resolves.toBeNull();
  });

  it("is null, and logs, when the catalogue cannot be read", async () => {
    listMock.mockRejectedValue(new Error("network down"));
    const provider = new OpenRouterProvider();

    await expect(provider.describeModel(MODEL_ID)).resolves.toBeNull();
    expect(loggerMock.warn).toHaveBeenCalledWith(
      "inference.openrouter.describe_model_unavailable",
      expect.objectContaining({ model: MODEL_ID }),
    );
  });

  it("reads the catalogue on every call: no cache to go stale", async () => {
    listMock.mockResolvedValue(catalogPages([{ id: MODEL_ID, contextLength: 100_000 }]));
    const provider = new OpenRouterProvider();

    await provider.describeModel(MODEL_ID);
    await provider.describeModel(MODEL_ID);

    expect(listMock).toHaveBeenCalledTimes(2);
  });
});

describe("modelInfoFromCatalogRow: unknown stays unknown", () => {
  it("has no price when the output price is missing, never a zero", () => {
    const info = modelInfoFromCatalogRow({ id: "m", pricing: { prompt: "0.000001" } });
    expect(info.price).toBeNull();
  });

  it("has no price when a price is malformed", () => {
    const info = modelInfoFromCatalogRow({
      id: "m",
      pricing: { prompt: "not-a-number", completion: "0.000001" },
    });
    expect(info.price).toBeNull();
  });

  it("keeps a real zero price: a free model is priced, at zero", () => {
    const info = modelInfoFromCatalogRow({ id: "m", pricing: { prompt: "0", completion: "0" } });
    expect(info.price).toEqual({
      currency: "USD",
      inputPerM: 0,
      outputPerM: 0,
      cacheReadPerM: null,
      cacheWritePerM: null,
      reasoningPerM: null,
    });
  });

  it("reports tool and reasoning support as unknown when the row lists no parameters", () => {
    const info = modelInfoFromCatalogRow({ id: "m" });
    expect(info.supportsTools).toBeNull();
    expect(info.supportsReasoning).toBeNull();
    expect(info.contextWindow).toBeNull();
    expect(info.maxOutputTokens).toBeNull();
  });

  it("counts the flat reasoning_effort tag as reasoning support", () => {
    const info = modelInfoFromCatalogRow({ id: "m", supportedParameters: ["reasoning_effort"] });
    expect(info.supportsReasoning).toBe(true);
    expect(info.supportsTools).toBe(false);
  });

  it("rejects an implausible window and output cap", () => {
    const info = modelInfoFromCatalogRow({
      id: "m",
      contextLength: -5,
      topProvider: { maxCompletionTokens: 1.5 },
    });
    expect(info.contextWindow).toBeNull();
    expect(info.maxOutputTokens).toBeNull();
  });
});
