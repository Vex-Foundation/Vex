/**
 * The OpenAI-compatible "verify connection" call, against a real local HTTP
 * server speaking Chat Completions.
 *
 * Pinned:
 *  - ONE request, carrying one tool, the key only as a Bearer header, the
 *    preset's spelling of the output cap;
 *  - a tool call in the answer is reported, but its absence is not a failure;
 *  - 401, 402, 404, 429 and 5xx map to `provider.*` codes whose copy names the
 *    preset and never carries the key, the address or the vendor's message;
 *  - a failure is never retried (a paid call is sent at most once);
 *  - plain http to anything but localhost is refused before anything is sent.
 */

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getOpenAICompatiblePreset } from "@vex-agent/inference/openai-compatible/presets.js";

vi.mock("../../logger/index.js", () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

const { verifyOpenAICompatibleConnection, VERIFY_TOOL_NAME } = await import(
  "../openai-compatible-test-client.js"
);

const KEY = "gsk-test-SECRET-value-123";

interface Seen {
  path: string;
  authorization: string | null;
  body: Record<string, unknown>;
}

let server: ReturnType<typeof createServer>;
let baseUrl = "";
let seen: Seen[] = [];
let answer: (res: ServerResponse) => void = () => undefined;

beforeEach(async () => {
  seen = [];
  server = createServer((req: IncomingMessage, res: ServerResponse) => {
    let raw = "";
    req.on("data", (chunk: Buffer) => {
      raw += chunk.toString("utf8");
    });
    req.on("end", () => {
      seen.push({
        path: req.url ?? "",
        authorization: req.headers.authorization ?? null,
        body: raw.length > 0 ? (JSON.parse(raw) as Record<string, unknown>) : {},
      });
      answer(res);
    });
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

function verify(preset = groq, apiKey: string | null = KEY) {
  return verifyOpenAICompatibleConnection(
    { preset, baseUrl, apiKey, model: "llama-3.3-70b-versatile" },
    { correlationId: "corr-1", timeoutMs: 5_000 },
  );
}

describe("verifyOpenAICompatibleConnection", () => {
  it("sends one tool-carrying request with a Bearer key and reports the tool call", async () => {
    answer = json(200, {
      id: "c1",
      choices: [
        {
          finish_reason: "tool_calls",
          message: {
            role: "assistant",
            tool_calls: [{ id: "t1", type: "function", function: { name: VERIFY_TOOL_NAME, arguments: "{}" } }],
          },
        },
      ],
    });
    const result = await verify();
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data.toolCallSeen).toBe(true);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.path).toBe("/v1/chat/completions");
    expect(seen[0]?.authorization).toBe(`Bearer ${KEY}`);
    const body = seen[0]?.body ?? {};
    expect(body.model).toBe("llama-3.3-70b-versatile");
    expect(body.stream).toBe(false);
    expect(body.max_completion_tokens).toBe(64);
    expect(body.max_tokens).toBeUndefined();
    expect(JSON.stringify(body.tools)).toContain(VERIFY_TOOL_NAME);
  });

  it("accepts an answer with no tool call (tool support unknown, not refused)", async () => {
    answer = json(200, { choices: [{ finish_reason: "stop", message: { role: "assistant", content: "ok" } }] });
    const result = await verify(ollama, null);
    expect(result).toMatchObject({ ok: true, data: { toolCallSeen: false } });
    expect(seen[0]?.authorization).toBeNull();
    expect(seen[0]?.body.max_tokens).toBe(64);
  });

  it.each([
    [401, "provider.invalid_api_key", "Groq rejected the API key"],
    [402, "provider.insufficient_credits", "Your Groq account has no credit"],
    [404, "provider.model_unsupported", "Groq could not find that model"],
    [400, "provider.model_unsupported", "supports tool calls"],
    [429, "provider.unavailable", "Groq is rate limiting"],
    [503, "provider.unavailable", "Groq is having a problem"],
  ])("maps %s to %s with copy that names the preset", async (status, code, copy) => {
    answer = json(status, { error: { message: `bad key ${KEY} at ${baseUrl}`, type: "x" } });
    const result = await verify();
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe(code);
      expect(result.error.message).toContain(copy);
      expect(result.error.message).not.toContain(KEY);
      expect(result.error.message).not.toContain("127.0.0.1");
      expect(result.error.message).not.toContain("bad key");
    }
    // Never retried, whatever the status.
    expect(seen).toHaveLength(1);
  });

  it("refuses plain http to a non-loopback host without sending anything", async () => {
    const fetchSpy = vi.fn<typeof fetch>();
    const result = await verifyOpenAICompatibleConnection(
      { preset: groq, baseUrl: "http://example.com/v1", apiKey: KEY, model: "m" },
      { correlationId: "corr-2", fetch: fetchSpy },
    );
    expect(result.ok).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("names a local server that is not running", async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    server = createServer();
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;
    await new Promise<void>((resolve) => server.close(() => resolve()));
    server = createServer();
    server.listen(0, "127.0.0.1");
    const result = await verifyOpenAICompatibleConnection(
      { preset: ollama, baseUrl: `http://127.0.0.1:${port}/v1`, apiKey: null, model: "m" },
      { correlationId: "corr-3", timeoutMs: 5_000 },
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("provider.unavailable");
      expect(result.error.message).toContain("Couldn't reach Ollama on this computer");
    }
  });
});
