/**
 * The Add key surface of the direct adapters, against a recorded fake
 * `fetch` (no network, fake keys): the key check is one small real-shaped
 * call, sent once, with a no-op tool; the model list reads the providers'
 * list endpoints, keeps only chat models, and fails with a status, never the
 * API's text.
 */

import { describe, expect, it } from "vitest";

import { checkAnthropicKey } from "@vex-agent/inference/anthropic/key-check.js";
import { listAnthropicModels } from "@vex-agent/inference/anthropic/models.js";
import { checkGeminiKey } from "@vex-agent/inference/gemini/key-check.js";
import { listGeminiModels } from "@vex-agent/inference/gemini/models.js";
import { readProviderErrorSignal } from "@vex-agent/inference/provider-error.js";
import { fakeFetch, jsonResponse, sseResponse, type RecordedRequest } from "./fake-fetch.js";

const CLAUDE_KEY = `sk-ant-api03-${"k".repeat(40)}`;
const GEMINI_KEY = `AIza${"K".repeat(35)}`;

function bodyOf(request: RecordedRequest | undefined): Record<string, unknown> {
  const body = request?.body;
  if (typeof body !== "object" || body === null || Array.isArray(body)) throw new Error("no JSON body");
  return Object.fromEntries(Object.entries(body));
}

const CLAUDE_OK = [
  {
    event: "message_start",
    data: {
      type: "message_start",
      message: {
        id: "msg_check",
        type: "message",
        role: "assistant",
        model: "claude-haiku-5-5",
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: 20, output_tokens: 1 },
      },
    },
  },
  { event: "content_block_start", data: { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } } },
  { event: "content_block_delta", data: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "OK" } } },
  { event: "content_block_stop", data: { type: "content_block_stop", index: 0 } },
  { event: "message_delta", data: { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 2 } } },
  { event: "message_stop", data: { type: "message_stop" } },
];

describe("the Anthropic key check", () => {
  it("is one small call to the chosen model with a no-op tool", async () => {
    const fake = fakeFetch([{ match: () => true, respond: () => sseResponse(CLAUDE_OK) }]);
    await checkAnthropicKey(CLAUDE_KEY, "claude-haiku-5-5", undefined, { fetch: fake.fetch });
    expect(fake.requests).toHaveLength(1);
    const body = bodyOf(fake.requests[0]);
    expect(body).toMatchObject({ model: "claude-haiku-5-5", max_tokens: 64, stream: true });
    expect(JSON.stringify(body.tools)).toContain("vex_connection_check");
  });

  it("fails once with the status and no API text on a refused key", async () => {
    const fake = fakeFetch([
      {
        match: () => true,
        respond: () =>
          jsonResponse(401, { type: "error", error: { type: "authentication_error", message: `invalid ${CLAUDE_KEY}` } }),
      },
    ]);
    const error = await checkAnthropicKey(CLAUDE_KEY, "claude-haiku-5-5", undefined, { fetch: fake.fetch }).catch(
      (err: unknown) => err,
    );
    expect(fake.requests).toHaveLength(1);
    expect(readProviderErrorSignal(error).status).toBe(401);
    expect(readProviderErrorSignal(error).errorType).toBe("authentication_error");
    expect(error instanceof Error ? error.message : "").not.toContain(CLAUDE_KEY);
    expect(error instanceof Error ? error.message : "").not.toContain("invalid");
  });
});

describe("the Anthropic model list", () => {
  it("reads GET /v1/models and keeps the Claude models that are not retired", async () => {
    const row = (id: string, lifecycle: string) => ({
      id,
      type: "model",
      display_name: id,
      created_at: "2026-10-01T00:00:00Z",
      lifecycle,
      max_input_tokens: 1_000_000,
      max_tokens: 128_000,
      capabilities: null,
    });
    const fake = fakeFetch([
      {
        match: (url, method) => method === "GET" && url.pathname === "/v1/models",
        respond: () =>
          jsonResponse(200, {
            data: [row("claude-sonnet-5-5", "active"), row("claude-2-1", "retired"), row("not-claude", "active")],
            has_more: false,
            first_id: "claude-sonnet-5-5",
            last_id: "not-claude",
          }),
      },
    ]);
    const rows = await listAnthropicModels(CLAUDE_KEY, undefined, { fetch: fake.fetch });
    expect(rows.map((r) => r.id)).toEqual(["claude-sonnet-5-5"]);
    expect(rows[0]?.contextWindow).toBe(1_000_000);
    expect(fake.requests[0]?.headers.get("authorization")).toBe(`Bearer ${CLAUDE_KEY}`);
  });

  it("fails with the status on a refused key", async () => {
    const fake = fakeFetch([
      { match: () => true, respond: () => jsonResponse(403, { type: "error", error: { type: "permission_error", message: "no" } }) },
    ]);
    const error = await listAnthropicModels(CLAUDE_KEY, undefined, { fetch: fake.fetch }).catch((err: unknown) => err);
    expect(readProviderErrorSignal(error).status).toBe(403);
  });
});

describe("the Gemini key check", () => {
  it("is one small call to the chosen model with a no-op function and no automatic continuation", async () => {
    const fake = fakeFetch([
      {
        match: () => true,
        respond: () =>
          sseResponse([
            { data: { candidates: [{ content: { role: "model", parts: [{ text: "OK" }] }, finishReason: "STOP" }] } },
          ]),
      },
    ]);
    await checkGeminiKey(GEMINI_KEY, "gemini-2.5-flash", undefined, { fetch: fake.fetch });
    expect(fake.requests).toHaveLength(1);
    expect(fake.requests[0]?.url).toContain("/models/gemini-2.5-flash:streamGenerateContent");
    const body = bodyOf(fake.requests[0]);
    expect(body.generationConfig).toMatchObject({ maxOutputTokens: 256 });
    expect(JSON.stringify(body.tools)).toContain("vex_connection_check");
  });

  it("fails once with the status and the bounded reason on a refused key", async () => {
    const fake = fakeFetch([
      {
        match: () => true,
        respond: () =>
          jsonResponse(400, {
            error: {
              code: 400,
              message: `API key not valid ${GEMINI_KEY}`,
              status: "INVALID_ARGUMENT",
              details: [{ "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason: "API_KEY_INVALID" }],
            },
          }),
      },
    ]);
    const error = await checkGeminiKey(GEMINI_KEY, "gemini-2.5-flash", undefined, { fetch: fake.fetch }).catch(
      (err: unknown) => err,
    );
    expect(fake.requests).toHaveLength(1);
    expect(readProviderErrorSignal(error).status).toBe(400);
    expect(readProviderErrorSignal(error).errorType).toBe("API_KEY_INVALID");
    expect(error instanceof Error ? error.message : "").not.toContain(GEMINI_KEY);
  });
});

describe("the Gemini model list", () => {
  it("keeps the text chat models that generate content", async () => {
    const model = (name: string, actions: string[]) => ({
      name: `models/${name}`,
      displayName: name,
      inputTokenLimit: 1_048_576,
      outputTokenLimit: 65_536,
      supportedGenerationMethods: actions,
    });
    const fake = fakeFetch([
      {
        match: (url, method) => method === "GET" && url.pathname.endsWith("/models"),
        respond: () =>
          jsonResponse(200, {
            models: [
              model("gemini-2.5-pro", ["generateContent", "countTokens"]),
              model("gemini-2.5-flash-image", ["generateContent"]),
              model("text-embedding-004", ["embedContent"]),
              model("gemini-2.5-flash-preview-tts", ["generateContent"]),
            ],
          }),
      },
    ]);
    const rows = await listGeminiModels(GEMINI_KEY, undefined, { fetch: fake.fetch });
    expect(rows.map((r) => r.id)).toEqual(["gemini-2.5-pro"]);
    expect(rows[0]?.contextWindow).toBe(1_048_576);
    expect(rows[0]?.reasoning.efforts).toEqual(["low", "medium", "high"]);
    expect(fake.requests[0]?.headers.get("x-goog-api-key")).toBe(GEMINI_KEY);
  });
});
