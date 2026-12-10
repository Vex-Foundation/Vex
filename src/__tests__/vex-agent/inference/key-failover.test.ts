/**
 * The key failover (`key-failover.ts`): a chat turn moves from the default key
 * to the next verified key, then to Vex Inference, ONLY on a failure that
 * guarantees nothing was charged and only before the first chunk. Never for a
 * mission, never after content, never twice to the same key. Test doubles
 * stand in for the providers; no network.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { KeyFailoverProvider, noChargeFailure, type FailoverMember } from "@vex-agent/inference/key-failover.js";
import { inferenceNoticeBus, type InferenceNoticeEvent } from "@vex-agent/inference/inference-notice-bus.js";
import { attachStatus, attachCauseCode } from "@vex-agent/inference/openrouter/errors.js";
import { attachNoChargeReason, attachRequestMayHaveRun } from "@vex-agent/inference/provider-error.js";
import { resolveSessionConfig } from "@vex-agent/inference/session-routing.js";
import type {
  InferenceConfig,
  InferenceProvider,
  InferenceRequestContext,
  InferenceResponse,
  InferenceUsage,
  ProviderMessage,
  RequestCost,
  StreamChunk,
} from "@vex-agent/inference/types.js";

function config(provider: string, model: string): InferenceConfig {
  return {
    provider,
    model,
    contextLimit: 128_000,
    maxOutputTokens: 4096,
    inputPricePerM: 1,
    outputPricePerM: 2,
    priceCurrency: "USD",
    cachePricePerM: null,
    cacheWritePricePerM: null,
    reasoningPricePerM: null,
    supportsReasoningEffort: false,
  };
}

function statusError(status: number): Error {
  return attachStatus(new Error(`refused status=${String(status)}`), status);
}

type Plan =
  | { readonly kind: "ok"; readonly text: string }
  | { readonly kind: "fail"; readonly error: Error }
  | { readonly kind: "fail_after_chunk"; readonly error: Error };

/** A provider double that records every call and follows its plan. */
class FakeProvider implements InferenceProvider {
  readonly displayName: string;
  streamCalls = 0;
  bufferedCalls = 0;
  lastMessages: ProviderMessage[] = [];
  lastConfig: InferenceConfig | null = null;
  readonly costs: InferenceConfig[] = [];

  constructor(
    readonly id: string,
    private readonly model: string,
    private readonly plan: Plan,
  ) {
    this.displayName = `${id}:${model}`;
  }

  async loadConfig(): Promise<InferenceConfig | null> {
    return config(this.id, this.model);
  }
  async describeModel(): Promise<null> {
    return null;
  }
  async *chatCompletionStream(
    messages: ProviderMessage[],
    _tools: unknown[],
    cfg: InferenceConfig,
  ): AsyncGenerator<StreamChunk> {
    this.streamCalls += 1;
    this.lastMessages = messages;
    this.lastConfig = cfg;
    if (this.plan.kind === "fail") throw this.plan.error;
    yield { type: "content", text: this.plan.kind === "ok" ? this.plan.text : "partial" };
    if (this.plan.kind === "fail_after_chunk") throw this.plan.error;
    yield { type: "done", finishReason: "stop" };
  }
  async chatCompletion(messages: ProviderMessage[], _tools: unknown[], cfg: InferenceConfig): Promise<InferenceResponse> {
    this.bufferedCalls += 1;
    this.lastMessages = messages;
    this.lastConfig = cfg;
    if (this.plan.kind !== "ok") throw this.plan.error;
    return {
      content: this.plan.text,
      toolCalls: null,
      usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
      malformedToolCallCount: 0,
    };
  }
  async chatCompletionSimple(): Promise<{ content: string; usage: InferenceUsage }> {
    return { content: "", usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 } };
  }
  async getBalance(): Promise<null> {
    return null;
  }
  calculateCost(_usage: InferenceUsage, cfg: InferenceConfig): RequestCost {
    this.costs.push(cfg);
    return {
      totalCost: 0,
      currency: "USD",
      breakdown: { promptCost: 0, completionCost: 0, cachedSavings: 0, reasoningCost: 0 },
    };
  }
}

const SESSION: InferenceRequestContext = { sessionId: "session-1", missionRunId: null };
const MISSION: InferenceRequestContext = { sessionId: "session-1", missionRunId: "run-1" };

function member(provider: FakeProvider, label: string): FailoverMember {
  return { provider, label };
}

async function drain(stream: AsyncIterable<StreamChunk>): Promise<string> {
  let text = "";
  for await (const chunk of stream) if (chunk.type === "content") text += chunk.text ?? "";
  return text;
}

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (err) {
    return err;
  }
  throw new Error("expected a rejection");
}

let notices: InferenceNoticeEvent[] = [];
let unsubscribe: () => void = () => undefined;
beforeEach(() => {
  notices = [];
  unsubscribe = inferenceNoticeBus.subscribe((event) => notices.push(event));
});
afterEach(() => unsubscribe());

describe("which failures may move a turn", () => {
  it.each([
    [401, "key_refused"],
    [403, "key_refused"],
    [402, "no_credit"],
    [429, "rate_limited"],
    [503, "unavailable"],
    [529, "unavailable"],
  ])("status %i moves (%s)", (status, reason) => {
    expect(noChargeFailure(statusError(status))).toBe(reason);
  });

  it.each([400, 404, 408, 413, 500, 502, 504, 524])("status %i never moves", (status) => {
    expect(noChargeFailure(statusError(status))).toBeNull();
  });

  it("a connection that was never made moves; one that may have reached the vendor does not", () => {
    const refused = attachCauseCode(new Error("connect failed"), "ECONNREFUSED");
    expect(noChargeFailure(refused)).toBe("unreachable");
    const dropped = attachRequestMayHaveRun(attachCauseCode(new Error("connect failed"), "ECONNREFUSED"));
    expect(noChargeFailure(dropped)).toBeNull();
    expect(noChargeFailure(attachCauseCode(new Error("reset"), "ECONNRESET"))).toBeNull();
    expect(noChargeFailure(new Error("no signal at all"))).toBeNull();
  });

  it("a direct adapter's no-charge mark moves, even on a status that otherwise never does", () => {
    // The Anthropic adapter marks a 5xx answered before the stream opened.
    expect(noChargeFailure(attachNoChargeReason(statusError(500), "unavailable"))).toBe("unavailable");
    expect(noChargeFailure(attachNoChargeReason(statusError(400), "key_refused"))).toBe("key_refused");
    // A Stop still wins over the mark.
    const stopped = attachNoChargeReason(statusError(500), "unavailable");
    stopped.name = "AbortError";
    expect(noChargeFailure(stopped)).toBeNull();
  });

  it("a Stop or a timeout never moves", () => {
    const stop = statusError(429);
    stop.name = "AbortError";
    expect(noChargeFailure(stop)).toBeNull();
    const timeout = statusError(503);
    timeout.name = "TimeoutError";
    expect(noChargeFailure(timeout)).toBeNull();
  });
});

describe("the key failover on a stream", () => {
  it("moves to the next key after a refusal, says so, and prices the turn by the key that answered", async () => {
    const primary = new FakeProvider("openrouter", "anthropic/claude-sonnet-4.5", { kind: "fail", error: statusError(429) });
    const backup = new FakeProvider("openai-compatible", "gpt-5", { kind: "ok", text: "hello" });
    const chain = new KeyFailoverProvider(primary, [member(backup, "Your OpenAI key")]);
    const requested = config("openrouter", "anthropic/claude-sonnet-4.5");

    expect(await drain(chain.chatCompletionStream([{ role: "user", content: "hi" }], [], requested, undefined, SESSION))).toBe("hello");
    expect(primary.streamCalls).toBe(1);
    expect(backup.streamCalls).toBe(1);
    expect(backup.lastConfig?.model).toBe("gpt-5");

    expect(notices).toEqual([
      expect.objectContaining({
        kind: "own_key_fallback",
        sessionId: "session-1",
        provider: "openrouter",
        model: "anthropic/claude-sonnet-4.5",
        servedProvider: "openai-compatible",
        servedProviderName: "Your OpenAI key",
        servedModel: "gpt-5",
        reason: "rate_limited",
      }),
    ]);

    const served = await resolveSessionConfig(chain, requested, "session-1");
    expect(served.provider).toBe("openai-compatible");
    expect(served.model).toBe("gpt-5");
    chain.calculateCost({ promptTokens: 1, completionTokens: 1, totalTokens: 2 }, served);
    expect(backup.costs).toHaveLength(1);
    expect(primary.costs).toHaveLength(0);
  });

  it("a model picked on an OpenAI-compatible default never reaches a backup: it runs its own, and the usage row says which", async () => {
    // The default key is Groq's; the session picked another model Groq lists.
    const primary = new FakeProvider("openai-compatible", "llama-3.3-70b-versatile", { kind: "fail", error: statusError(401) });
    const backup = new FakeProvider("openrouter", "anthropic/claude-sonnet-4.5", { kind: "ok", text: "hello" });
    const chain = new KeyFailoverProvider(primary, [member(backup, "Your OpenRouter key")]);
    const picked = config("openai-compatible", "llama-3.1-8b-instant");

    expect(await drain(chain.chatCompletionStream([{ role: "user", content: "hi" }], [], picked, undefined, SESSION))).toBe("hello");
    expect(primary.lastConfig?.model).toBe("llama-3.1-8b-instant");
    expect(backup.lastConfig?.model).toBe("anthropic/claude-sonnet-4.5");
    expect(notices).toEqual([
      expect.objectContaining({
        kind: "own_key_fallback",
        provider: "openai-compatible",
        model: "llama-3.1-8b-instant",
        servedProvider: "openrouter",
        servedModel: "anthropic/claude-sonnet-4.5",
        reason: "key_refused",
      }),
    ]);
    // The turn's usage row is written from the served config.
    const served = await resolveSessionConfig(chain, picked, "session-1");
    expect([served.provider, served.model]).toEqual(["openrouter", "anthropic/claude-sonnet-4.5"]);
  });

  it("a later turn the default serves is priced by the default again", async () => {
    let fail = true;
    const primary = new FakeProvider("openrouter", "m", { kind: "ok", text: "default" });
    const original = primary.chatCompletionStream.bind(primary);
    primary.chatCompletionStream = (...args) => {
      if (fail) {
        fail = false;
        return (async function* () {
          throw statusError(503);
        })();
      }
      return original(...args);
    };
    const backup = new FakeProvider("openai-compatible", "gpt-5", { kind: "ok", text: "backup" });
    const chain = new KeyFailoverProvider(primary, [member(backup, "Your OpenAI key")]);
    const requested = config("openrouter", "m");
    expect(await drain(chain.chatCompletionStream([], [], requested, undefined, SESSION))).toBe("backup");
    expect(await drain(chain.chatCompletionStream([], [], requested, undefined, SESSION))).toBe("default");
    expect(await resolveSessionConfig(chain, requested, "session-1")).toBe(requested);
  });

  it("never moves a failure that may have been charged", async () => {
    const primary = new FakeProvider("openrouter", "m", { kind: "fail", error: statusError(500) });
    const backup = new FakeProvider("openai-compatible", "gpt-5", { kind: "ok", text: "backup" });
    const chain = new KeyFailoverProvider(primary, [member(backup, "Your OpenAI key")]);
    const err = await rejection(drain(chain.chatCompletionStream([], [], config("openrouter", "m"), undefined, SESSION)));
    expect(err).toBeInstanceOf(Error);
    expect(backup.streamCalls).toBe(0);
    expect(notices).toEqual([]);
  });

  it("never moves once the default has streamed anything", async () => {
    const primary = new FakeProvider("openrouter", "m", { kind: "fail_after_chunk", error: statusError(429) });
    const backup = new FakeProvider("openai-compatible", "gpt-5", { kind: "ok", text: "backup" });
    const chain = new KeyFailoverProvider(primary, [member(backup, "Your OpenAI key")]);
    await rejection(drain(chain.chatCompletionStream([], [], config("openrouter", "m"), undefined, SESSION)));
    expect(backup.streamCalls).toBe(0);
  });

  it("never moves a mission's call", async () => {
    const primary = new FakeProvider("openrouter", "m", { kind: "fail", error: statusError(429) });
    const backup = new FakeProvider("openai-compatible", "gpt-5", { kind: "ok", text: "backup" });
    const chain = new KeyFailoverProvider(primary, [member(backup, "Your OpenAI key")]);
    await rejection(drain(chain.chatCompletionStream([], [], config("openrouter", "m"), undefined, MISSION)));
    await rejection(chain.chatCompletion([], [], config("openrouter", "m"), MISSION));
    expect(backup.streamCalls).toBe(0);
    expect(backup.bufferedCalls).toBe(0);
  });

  it("never moves a call with no session (a background one-shot)", async () => {
    const primary = new FakeProvider("openrouter", "m", { kind: "fail", error: statusError(429) });
    const backup = new FakeProvider("openai-compatible", "gpt-5", { kind: "ok", text: "backup" });
    const chain = new KeyFailoverProvider(primary, [member(backup, "Your OpenAI key")]);
    await rejection(drain(chain.chatCompletionStream([], [], config("openrouter", "m"))));
    expect(backup.streamCalls).toBe(0);
  });

  it("does not move after a Stop", async () => {
    const primary = new FakeProvider("openrouter", "m", { kind: "fail", error: statusError(429) });
    const backup = new FakeProvider("openai-compatible", "gpt-5", { kind: "ok", text: "backup" });
    const chain = new KeyFailoverProvider(primary, [member(backup, "Your OpenAI key")]);
    const stop = new AbortController();
    stop.abort();
    await rejection(drain(chain.chatCompletionStream([], [], config("openrouter", "m"), stop.signal, SESSION)));
    expect(backup.streamCalls).toBe(0);
  });

  it("tries each member once, in order, and reports the last refusal when all fail", async () => {
    const primary = new FakeProvider("openrouter", "m", { kind: "fail", error: statusError(401) });
    const second = new FakeProvider("openai-compatible", "gpt-5", { kind: "fail", error: statusError(402) });
    const vex = new FakeProvider("vexcloud", "vex-model", { kind: "fail", error: statusError(429) });
    const chain = new KeyFailoverProvider(primary, [member(second, "Your OpenAI key"), member(vex, "Vex Inference")]);
    const err = await rejection(drain(chain.chatCompletionStream([], [], config("openrouter", "m"), undefined, SESSION)));
    expect(err instanceof Error ? err.message : "").toContain("429");
    expect([primary.streamCalls, second.streamCalls, vex.streamCalls]).toEqual([1, 1, 1]);
    expect(notices).toEqual([]);
  });

  it("stops at a member whose failure may have been charged", async () => {
    const primary = new FakeProvider("openrouter", "m", { kind: "fail", error: statusError(429) });
    const second = new FakeProvider("openai-compatible", "gpt-5", { kind: "fail", error: statusError(500) });
    const vex = new FakeProvider("vexcloud", "vex-model", { kind: "ok", text: "vex" });
    const chain = new KeyFailoverProvider(primary, [member(second, "Your OpenAI key"), member(vex, "Vex Inference")]);
    await rejection(drain(chain.chatCompletionStream([], [], config("openrouter", "m"), undefined, SESSION)));
    expect(vex.streamCalls).toBe(0);
  });

  it("names the default's reason when Vex Inference answers after a second refusal", async () => {
    const primary = new FakeProvider("openrouter", "m", { kind: "fail", error: statusError(402) });
    const second = new FakeProvider("openai-compatible", "gpt-5", { kind: "fail", error: statusError(429) });
    const vex = new FakeProvider("vexcloud", "vex-model", { kind: "ok", text: "vex" });
    const chain = new KeyFailoverProvider(primary, [member(second, "Your OpenAI key"), member(vex, "Vex Inference")]);
    expect(await drain(chain.chatCompletionStream([], [], config("openrouter", "m"), undefined, SESSION))).toBe("vex");
    expect(notices).toEqual([
      expect.objectContaining({ servedProvider: "vexcloud", servedProviderName: "Vex Inference", reason: "no_credit" }),
    ]);
  });

  it("hands a member no reasoning replay made by the default", async () => {
    const primary = new FakeProvider("openrouter", "m", { kind: "fail", error: statusError(429) });
    const backup = new FakeProvider("openai-compatible", "gpt-5", { kind: "ok", text: "ok" });
    const chain = new KeyFailoverProvider(primary, [member(backup, "Your OpenAI key")]);
    const replay = { detailCount: 1, byteLength: 10, toJSON: () => "1" };
    await drain(
      chain.chatCompletionStream(
        [{ role: "assistant", content: "", reasoningReplay: replay }],
        [],
        config("openrouter", "m"),
        undefined,
        SESSION,
      ),
    );
    expect(backup.lastMessages).toEqual([{ role: "assistant", content: "" }]);
  });
});

describe("the key failover on a buffered call", () => {
  it("moves after a refusal and records the answering key", async () => {
    const primary = new FakeProvider("openrouter", "m", { kind: "fail", error: statusError(401) });
    const backup = new FakeProvider("openai-compatible", "gpt-5", { kind: "ok", text: "buffered" });
    const chain = new KeyFailoverProvider(primary, [member(backup, "Your OpenAI key")]);
    const requested = config("openrouter", "m");
    const response = await chain.chatCompletion([], [], requested, SESSION);
    expect(response.content).toBe("buffered");
    expect((await resolveSessionConfig(chain, requested, "session-1")).model).toBe("gpt-5");
    expect(notices).toHaveLength(1);
  });

  it("reads everything else from the default", async () => {
    const primary = new FakeProvider("openrouter", "m", { kind: "ok", text: "x" });
    const backup = new FakeProvider("openai-compatible", "gpt-5", { kind: "ok", text: "y" });
    const chain = new KeyFailoverProvider(primary, [member(backup, "Your OpenAI key")]);
    expect(chain.id).toBe("openrouter");
    expect((await chain.loadConfig())?.model).toBe("m");
    expect(chain.backupCount).toBe(1);
  });
});
