/**
 * The OpenAI-compatible transport against a REAL local HTTP server.
 *
 * The server (`helpers/sse-chat-server.ts`) speaks the Chat Completions wire
 * protocol on 127.0.0.1, so every case goes through the real `fetch`, real
 * sockets and a real SSE body. What is pinned:
 *   - one request per call, whatever fails: no retry after a status, a
 *     dropped connection or a timeout (a paid call is never resent);
 *   - the key only as a Bearer header, and a redirect never followed;
 *   - Stop, stream-bound and deadline aborts tear the connection down and
 *     surface as `AbortError` or a timeout;
 *   - errors are named, lean and scrubbed.
 */

import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";

import {
  getModels,
  postChatCompletion,
  streamChatCompletion,
  type OpenAICompatibleEndpoint,
} from "@vex-agent/inference/openai-compatible/transport.js";
import { InferenceTimeoutError } from "@vex-agent/inference/inference-timeout.js";
import { readProviderErrorSignal, requestMayHaveRun } from "@vex-agent/inference/provider-error.js";
import {
  completionBody,
  contentChunk,
  errorBody,
  finishChunk,
  startSseChatServer,
  usageChunk,
  type ChatHandler,
  type SseChatServer,
} from "../../../helpers/sse-chat-server.js";

const KEY = "sk-test-transport-key";
let server: SseChatServer | null = null;
let rawServer: Server | null = null;

afterEach(async () => {
  await server?.close();
  server = null;
  await new Promise<void>((resolve) => (rawServer === null ? resolve() : rawServer.close(() => resolve())));
  rawServer = null;
});

async function serve(...handlers: ChatHandler[]): Promise<OpenAICompatibleEndpoint> {
  server = await startSseChatServer(handlers);
  return { baseUrl: `${server.url}/v1`, apiKey: KEY, providerName: "Groq" };
}

function requireServer(): SseChatServer {
  if (server === null) throw new Error("no server");
  return server;
}

async function collect(stream: AsyncGenerator<Record<string, unknown>>): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = [];
  for await (const chunk of stream) out.push(chunk);
  return out;
}

async function rejection(promise: Promise<unknown>): Promise<Error> {
  try {
    await promise;
  } catch (err) {
    if (err instanceof Error) return err;
    throw new Error(`rejected with a non-Error: ${String(err)}`);
  }
  throw new Error("expected a rejection");
}

describe("buffered chat completion", () => {
  it("posts once to /chat/completions with the key as a Bearer header", async () => {
    const endpoint = await serve(async (r) => r.json(200, completionBody("hello")));
    const body = await postChatCompletion(endpoint, { model: "m", messages: [{ role: "user", content: "hi" }] });

    expect(body).toMatchObject({ choices: [{ message: { content: "hello" } }] });
    const s = requireServer();
    expect(s.requests).toHaveLength(1);
    expect(s.requests[0]).toMatchObject({ path: "/v1/chat/completions", method: "POST", stream: false });
    expect(s.requests[0]?.authorization).toBe(`Bearer ${KEY}`);
    expect(s.requests[0]?.body).toMatchObject({ model: "m", stream: false });
  });

  it("sends no Authorization header for a keyless endpoint", async () => {
    const endpoint = await serve(async (r) => r.json(200, completionBody("ok")));
    await postChatCompletion({ ...endpoint, apiKey: null }, { model: "m", messages: [] });
    expect(requireServer().requests[0]?.authorization).toBeNull();
  });

  it.each([
    [401, "UnauthorizedResponseError"],
    [402, "PaymentRequiredResponseError"],
    [429, "TooManyRequestsResponseError"],
    [500, "InternalServerResponseError"],
    [503, "ServiceUnavailableResponseError"],
  ])("a %i is one request and a named error, never a retry", async (status, errorClass) => {
    const endpoint = await serve(async (r) =>
      r.json(status, { error: { message: `nope ${KEY}`, type: "rate_limit_exceeded" } }, { "retry-after": "7" }),
    );
    const err = await rejection(postChatCompletion(endpoint, { model: "m", messages: [] }));

    expect(requireServer().requests).toHaveLength(1);
    expect(requestMayHaveRun(err)).toBe(true);
    expect(readProviderErrorSignal(err)).toEqual({
      providerName: "Groq",
      status,
      errorClass,
      // The status is the signal; a vendor's own word never outranks it.
      errorType: null,
      retryAfterSeconds: 7,
    });
    expect(err.message).toMatch(/^Groq chat completion failed: status=\d+/);
    expect(err.message).not.toContain(KEY);
    expect(Object.keys(err)).toEqual([]);
  });

  it("a 200 carrying an error object is an error", async () => {
    const endpoint = await serve(async (r) => r.json(200, errorBody(400, "model not loaded")));
    const err = await rejection(postChatCompletion(endpoint, { model: "m", messages: [] }));
    expect(err.message).toContain("model not loaded");
  });

  it("a body that is not JSON is a validation error", async () => {
    rawServer = createServer((_req, res) => {
      res.writeHead(200, { "content-type": "application/json", connection: "close" });
      res.end("<html>hello</html>");
    });
    const url = await listen(rawServer);
    const err = await rejection(
      postChatCompletion({ baseUrl: url, apiKey: KEY, providerName: "Custom endpoint" }, { model: "m", messages: [] }),
    );
    expect(readProviderErrorSignal(err).errorClass).toBe("ResponseValidationError");
  });

  it("refuses a redirect instead of following it with the key", async () => {
    let hits = 0;
    rawServer = createServer((req, res) => {
      hits += 1;
      if (req.url === "/v1/chat/completions") {
        res.writeHead(307, { location: "/elsewhere/chat/completions", connection: "close" });
        res.end();
        return;
      }
      res.writeHead(200, { "content-type": "application/json", connection: "close" });
      res.end(JSON.stringify(completionBody("followed")));
    });
    const url = await listen(rawServer);
    const err = await rejection(
      postChatCompletion({ baseUrl: `${url}/v1`, apiKey: KEY, providerName: "Custom endpoint" }, { model: "m", messages: [] }),
    );
    expect(readProviderErrorSignal(err).errorClass).toBe("ConnectionError");
    expect(hits).toBe(1);
  });

  it("refuses an address the custom rule does not allow, before any request", async () => {
    let called = 0;
    const fakeFetch: typeof fetch = async () => {
      called += 1;
      return new Response("{}");
    };
    for (const baseUrl of ["http://localhost.evil.com/v1", "http://user:pw@localhost/v1", "ftp://localhost/v1"]) {
      const err = await rejection(
        postChatCompletion({ baseUrl, apiKey: KEY, providerName: "Custom endpoint" }, { model: "m" }, undefined, { fetch: fakeFetch }),
      );
      expect(readProviderErrorSignal(err).errorClass).toBe("InvalidRequestError");
      expect(requestMayHaveRun(err)).toBe(false);
      expect(err.message).not.toContain("evil.com");
    }
    expect(called).toBe(0);
  });

  it("a refused connection is a ConnectionError with its errno code", async () => {
    rawServer = createServer();
    const url = await listen(rawServer);
    await new Promise<void>((resolve) => rawServer?.close(() => resolve()));
    rawServer = null;
    const err = await rejection(postChatCompletion({ baseUrl: url, apiKey: KEY, providerName: "Ollama" }, { model: "m" }));
    expect(readProviderErrorSignal(err).errorClass).toBe("ConnectionError");
    expect(Reflect.get(err, "causeCode")).toBe("ECONNREFUSED");
    // Nothing left this machine, so the request is not marked as possibly run.
    expect(requestMayHaveRun(err)).toBe(false);
  });

  it("the deadline aborts a hung request as a timeout, and the request is not resent", async () => {
    const endpoint = await serve(async (r) => r.hang());
    const err = await rejection(postChatCompletion(endpoint, { model: "m" }, undefined, { deadlineMs: 150 }));
    expect(err.name).toBe("TimeoutError");
    expect(readProviderErrorSignal(err).errorClass).toBe("RequestTimeoutError");
    await requireServer().waitForOutcomes(1);
    expect(requireServer().outcomes[0]?.clientAborted).toBe(true);
    expect(requireServer().requests).toHaveLength(1);
  });

  it("a user Stop is an AbortError and tears the connection down", async () => {
    const endpoint = await serve(async (r) => r.hang());
    const controller = new AbortController();
    const pending = rejection(postChatCompletion(endpoint, { model: "m" }, controller.signal));
    await waitUntil(() => requireServer().requests.length === 1);
    controller.abort();
    const err = await pending;
    expect(err.name).toBe("AbortError");
    expect(readProviderErrorSignal(err).errorClass).toBe("RequestAbortedError");
    await requireServer().waitForOutcomes(1);
    expect(requireServer().outcomes[0]?.clientAborted).toBe(true);
  });
});

describe("streamed chat completion", () => {
  it("yields each chunk in order and stops at [DONE]", async () => {
    const endpoint = await serve(async (r) => {
      r.comment();
      r.event(contentChunk("Hel"));
      r.event(contentChunk("lo"));
      r.event(finishChunk("stop"));
      r.event(usageChunk(10, 2));
      r.done();
    });
    const chunks = await collect(streamChatCompletion(endpoint, { model: "m", messages: [] }));

    expect(chunks).toHaveLength(4);
    expect(chunks[0]).toMatchObject({ choices: [{ delta: { content: "Hel" } }] });
    expect(chunks[3]).toMatchObject({ usage: { prompt_tokens: 10 } });
    const s = requireServer();
    expect(s.requests).toHaveLength(1);
    expect(s.requests[0]).toMatchObject({ path: "/v1/chat/completions", stream: true });
    expect(s.requests[0]?.authorization).toBe(`Bearer ${KEY}`);
  });

  it("a mid-stream error chunk is thrown as a named error after the chunks before it", async () => {
    const endpoint = await serve(async (r) => {
      r.event(contentChunk("partial"));
      r.event({ error: { message: "upstream overloaded", type: "server_error" } });
      r.done();
    });
    const seen: Record<string, unknown>[] = [];
    let caught: unknown = null;
    try {
      for await (const chunk of streamChatCompletion(endpoint, { model: "m" })) seen.push(chunk);
    } catch (err) {
      caught = err;
    }
    expect(seen).toHaveLength(1);
    expect(caught).toBeInstanceOf(Error);
    expect(readProviderErrorSignal(caught)).toMatchObject({ providerName: "Groq", errorType: "server_error" });
    expect(requireServer().requests).toHaveLength(1);
  });

  it("a status before the stream starts is a named error, one request", async () => {
    const endpoint = await serve(async (r) => r.json(401, { error: { message: "invalid api key" } }));
    const err = await rejection(collect(streamChatCompletion(endpoint, { model: "m" })));
    expect(readProviderErrorSignal(err)).toMatchObject({ status: 401, errorClass: "UnauthorizedResponseError" });
    expect(requireServer().requests).toHaveLength(1);
  });

  it("a server that does not stream is refused", async () => {
    const endpoint = await serve(async (r) => r.json(200, completionBody("not streamed")));
    const err = await rejection(collect(streamChatCompletion(endpoint, { model: "m" })));
    expect(readProviderErrorSignal(err).errorClass).toBe("ResponseValidationError");
    // The endpoint answered (and may have billed): never resent as buffered.
    expect(requestMayHaveRun(err)).toBe(true);
  });

  it("a malformed event is a validation error", async () => {
    rawServer = createServer((_req, res) => {
      res.writeHead(200, { "content-type": "text/event-stream", connection: "close" });
      res.end("data: {not json\n\n");
    });
    const url = await listen(rawServer);
    const err = await rejection(
      collect(streamChatCompletion({ baseUrl: url, apiKey: null, providerName: "LM Studio" }, { model: "m" })),
    );
    expect(readProviderErrorSignal(err).errorClass).toBe("ResponseValidationError");
  });

  it("reads events split across reads and a final event with no trailing blank line", async () => {
    rawServer = createServer((_req, res) => {
      res.writeHead(200, { "content-type": "text/event-stream", connection: "close" });
      const event = `data: ${JSON.stringify(contentChunk("split"))}\r\n\r\n`;
      res.write(event.slice(0, 20));
      setTimeout(() => {
        res.write(event.slice(20));
        res.end(`data: ${JSON.stringify(finishChunk("stop"))}`);
      }, 20);
    });
    const url = await listen(rawServer);
    const chunks = await collect(streamChatCompletion({ baseUrl: url, apiKey: null, providerName: "Ollama" }, { model: "m" }));
    expect(chunks).toHaveLength(2);
    expect(chunks[0]).toMatchObject({ choices: [{ delta: { content: "split" } }] });
  });

  it("a Stop during a silent stretch ends the stream as an AbortError and closes the socket", async () => {
    const endpoint = await serve(async (r) => {
      r.event(contentChunk("first"));
      await r.hang();
    });
    const controller = new AbortController();
    const seen: Record<string, unknown>[] = [];
    let caught: unknown = null;
    try {
      for await (const chunk of streamChatCompletion(endpoint, { model: "m" }, controller.signal)) {
        seen.push(chunk);
        controller.abort();
      }
    } catch (err) {
      caught = err;
    }
    expect(seen).toHaveLength(1);
    expect(caught).toMatchObject({ name: "AbortError" });
    await requireServer().waitForSocketsClosed();
    expect(requireServer().requests).toHaveLength(1);
  });

  it("a stream bound's abort is a timeout, not a Stop", async () => {
    const endpoint = await serve(async (r) => {
      r.sseHeaders();
      await r.hang();
    });
    const controller = new AbortController();
    setTimeout(() => controller.abort(new InferenceTimeoutError("first_chunk")), 100);
    const err = await rejection(collect(streamChatCompletion(endpoint, { model: "m" }, controller.signal)));
    expect(err.name).toBe("TimeoutError");
    expect(readProviderErrorSignal(err).errorClass).toBe("RequestTimeoutError");
    await requireServer().waitForSocketsClosed();
  });

  it("a consumer that stops early cancels the body", async () => {
    const endpoint = await serve(async (r) => {
      r.event(contentChunk("one"));
      await r.hang();
    });
    for await (const chunk of streamChatCompletion(endpoint, { model: "m" })) {
      expect(chunk).toMatchObject({ choices: [{ delta: { content: "one" } }] });
      break;
    }
    await requireServer().waitForSocketsClosed();
  });
});

describe("model list", () => {
  it("GETs /models with the key and returns the JSON", async () => {
    const endpoint = await serve(async (r) => r.json(200, { object: "list", data: [{ id: "llama" }] }));
    expect(await getModels(endpoint)).toEqual({ object: "list", data: [{ id: "llama" }] });
    expect(requireServer().requests[0]).toMatchObject({ path: "/v1/models", method: "GET" });
    expect(requireServer().requests[0]?.authorization).toBe(`Bearer ${KEY}`);
  });
});

async function listen(target: Server): Promise<string> {
  await new Promise<void>((resolve) => target.listen(0, "127.0.0.1", resolve));
  const address: AddressInfo | string | null = target.address();
  if (address === null || typeof address === "string") throw new Error("expected a TCP address");
  return `http://127.0.0.1:${address.port}`;
}

async function waitUntil(ready: () => boolean, timeoutMs = 2_000): Promise<void> {
  const started = Date.now();
  while (!ready()) {
    if (Date.now() - started > timeoutMs) throw new Error("condition not met in time");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
