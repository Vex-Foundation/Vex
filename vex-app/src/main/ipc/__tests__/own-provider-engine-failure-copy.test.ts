/**
 * The user's own (OpenAI-compatible) provider: chat errors on 401, 402 and
 * 429 name the preset in effect, from REAL transport errors (a local HTTP
 * server answering the status), and never carry the key, the address or the
 * vendor's text. A session pick on this provider runs only for the
 * configured model or a model whose window the bundled table knows.
 */

import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../../logger/index.js", () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

const { postChatCompletion } = await import("@vex-agent/inference/openai-compatible/transport.js");
const { classifyEngineError } = await import("../chat/engine-failure-copy.js");
const { checkModelPick } = await import("../chat/model-pick.js");
const { activeInferenceProviderMode, activeProviderDisplayName } = await import(
  "../../vex-cloud/active-mode.js"
);

const KEY = "gsk-SECRET-key-999";
let server: ReturnType<typeof createServer>;
let baseUrl = "";
let status = 200;

beforeAll(async () => {
  server = createServer((req, res: ServerResponse) => {
    req.resume();
    req.on("end", () => {
      res.writeHead(status, { "content-type": "application/json", "retry-after": "17", connection: "close" });
      res.end(JSON.stringify({ error: { message: `upstream says ${KEY}`, type: "x" } }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

afterEach(() => {
  delete process.env.AGENT_PROVIDER;
  delete process.env.AGENT_PROVIDER_PRESET;
  delete process.env.AGENT_MODEL;
});

async function realFailure(code: number): Promise<unknown> {
  status = code;
  try {
    await postChatCompletion({ baseUrl, apiKey: KEY, providerName: "Groq" }, { model: "m", messages: [] });
  } catch (cause) {
    return cause;
  }
  throw new Error("expected a failure");
}

describe("chat errors on the user's own provider", () => {
  it("names the preset in effect", () => {
    process.env.AGENT_PROVIDER = "openai-compatible";
    process.env.AGENT_PROVIDER_PRESET = "groq";
    expect(activeInferenceProviderMode()).toBe("openai-compatible");
    expect(activeProviderDisplayName()).toBe("Groq");
  });

  it.each([
    [401, "provider.invalid_api_key", "Groq rejected the API key"],
    [402, "provider.insufficient_credits", "Your Groq account has no credit left"],
    [429, "provider.unavailable", "Groq is rate limiting your account. Try again in 17s."],
  ])("%s names Groq", async (code, errorCode, copy) => {
    const error = classifyEngineError(await realFailure(code), "corr", "openai-compatible", "Groq");
    expect(error.code).toBe(errorCode);
    expect(error.message).toContain(copy);
    expect(error.message).not.toContain(KEY);
    expect(error.message).not.toContain("127.0.0.1");
    expect(error.message).not.toContain("upstream");
  });

  it("keeps the OpenRouter copy unchanged", async () => {
    const error = classifyEngineError(await realFailure(401), "corr", "openrouter");
    expect(error.message).toBe("The inference provider rejected the API key. Verify it in provider setup and retry.");
  });
});

describe("a session pick on the user's own provider", () => {
  const signal = new AbortController().signal;

  it("runs the configured model and any model whose window and tools the table knows", async () => {
    process.env.AGENT_PROVIDER = "openai-compatible";
    process.env.AGENT_PROVIDER_PRESET = "groq";
    process.env.AGENT_MODEL = "my-finetune";
    await expect(
      checkModelPick({ provider: "openai-compatible", modelId: "my-finetune" }, "c", signal),
    ).resolves.toBeNull();
    await expect(
      checkModelPick({ provider: "openai-compatible", modelId: "llama-3.1-8b-instant" }, "c", signal),
    ).resolves.toBeNull();
  });

  it("refuses an unknown model and a pick made for another backend, naming the preset", async () => {
    process.env.AGENT_PROVIDER = "openai-compatible";
    process.env.AGENT_PROVIDER_PRESET = "groq";
    process.env.AGENT_MODEL = "llama-3.3-70b-versatile";
    const unknown = await checkModelPick({ provider: "openai-compatible", modelId: "brand-new" }, "c", signal);
    expect(unknown?.message).toContain("context window of brand-new on Groq");
    const other = await checkModelPick({ provider: "openrouter", modelId: "openai/gpt-5" }, "c", signal);
    expect(other?.message).toContain("Vex now runs on Groq");
  });
});
