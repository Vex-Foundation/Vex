import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { StreamChunk } from "@vex-agent/inference/types.js";

// ── Mocks ─────────────────────────────────────────────────────

const mockAddMessage = vi.fn();
const mockAddEngineMessage = vi.fn();
const mockGetLiveMessages = vi.fn().mockResolvedValue([]);
const mockGetOperatorInstructionsAfter = vi.fn().mockResolvedValue([]);
const mockDispatchTool = vi.fn();
const mockIncrementIterations = vi.fn().mockResolvedValue(1);
const mockUpdateStatus = vi.fn();
const mockSetLastCheckpoint = vi.fn();

// The turn loop registers a compaction-apply boundary action. Stubbed inert
// here: none of these tests exercise compaction, and the real module pulls the
// archive/messages graph these harnesses deliberately mock. The action's own
// behaviour lives in `turn-loop/compaction-apply-consumer.test.ts`.
vi.mock("@vex-agent/engine/compaction/apply/index.js", () => ({
  createCompactionApplyAction: () => ({
    name: "compaction_apply",
    phase: "apply" as const,
    run: async () => ({ kind: "continue" as const }),
  }),
}));

vi.mock("@vex-agent/db/repos/messages.js", () => ({
  addMessage: (...a: unknown[]) => mockAddMessage(...a),
  addEngineMessage: (...a: unknown[]) => mockAddEngineMessage(...a),
  addMessageReturningId: vi.fn().mockResolvedValue({
    id: 1,
    role: "assistant",
    content: "",
    timestamp: new Date().toISOString(),
  }),
  getLiveMessages: (...a: unknown[]) => mockGetLiveMessages(...a),
  getOperatorInstructionsAfter: (...a: unknown[]) => mockGetOperatorInstructionsAfter(...a),
}));

// Puzzle 2 `engine/events/index.ts` barrel routes assistant + engine message
// writes through `appendMessage` / `appendEngineMessage` (own-tx +
// emit-after-commit). The engine-internal `turn.ts` / `operator-instructions`
// / runner internals all import via this barrel, so mocking it here maps the
// new API back to the legacy `mockAddMessage` / `mockAddEngineMessage` spies
// that existing tests already assert on. Event-spine behavior is owned by
// `append-transcript.test.ts`; tests here only care about transcript writes.
vi.mock("@vex-agent/engine/events/index.js", () => ({
  appendMessage: (...a: unknown[]) => mockAddMessage(...a),
  appendEngineMessage: (...a: unknown[]) => mockAddEngineMessage(...a),
  emitTranscriptAppend: vi.fn(),
  // 9-5a: executeTurn emits stream deltas through this barrel. Stub the bus so
  // a streaming provider used in these tests doesn't crash on `emit`.
  streamDeltaBus: { emit: vi.fn(), subscribe: vi.fn(), size: vi.fn(), clear: vi.fn() },
  toStreamDeltaEvent: vi.fn(),
  // Terminal signal for an aborted turn — these very tests drive the abort
  // path, so `executeTurn` reaches this emit.
  toStreamAbortedEvent: vi.fn(),
}));

vi.mock("@vex-agent/db/repos/mission-runs.js", () => ({
  incrementIterations: (...a: unknown[]) => mockIncrementIterations(...a),
  updateStatus: (...a: unknown[]) => mockUpdateStatus(...a),
  setLastCheckpoint: (...a: unknown[]) => mockSetLastCheckpoint(...a),
}));

vi.mock("@vex-agent/tools/dispatcher.js", () => ({
  dispatchTool: (...a: unknown[]) => mockDispatchTool(...a),
}));

const mockGetSessionForLoop = vi.fn().mockResolvedValue({ tokenCount: 0 });

vi.mock("@vex-agent/db/repos/sessions.js", () => ({
  updateTokenCount: vi.fn(),
  setRollingSummary: vi.fn(),
  archivePrefix: vi.fn(),
  forkToolMessageToArchive: vi.fn(),
  getSession: (...a: unknown[]) => mockGetSessionForLoop(...a),
}));

const mockForcedFallback = vi.fn().mockResolvedValue({
  kind: "committed",
  generation: 1,
  archivedMessages: 3,
  jobId: 7,
  redactionCounts: { hard: 0, mask: 0 },
  planMode: "prefix",
});

vi.mock("@vex-agent/engine/compact-jobs/forced-fallback.js", () => ({
  maybeRunForcedCompactFallback: (...a: unknown[]) => mockForcedFallback(...a),
}));

// PR2 cutover: the post-compact resume packet is fetched from DB inside the
// turn loop via `buildResumePacket`. The implementation runs SQL queries via
// `@vex-agent/db/client.js` (already mocked above) and falls back to "" on
// any failure / empty result, so the default mocks keep the resume packet
// empty by design — tests that exercise the bridge counter add their own
// db client mocks to inject content.

vi.mock("@vex-agent/db/repos/approvals.js", () => ({
  enqueue: vi.fn(),
  enqueueWith: vi.fn(),
}));

vi.mock("@vex-agent/db/repos/approval-intents.js", () => ({
  createWith: vi.fn(),
}));

vi.mock("@vex-agent/db/repos/usage.js", () => ({
  logUsage: vi.fn(),
}));

vi.mock("@vex-agent/db/client.js", () => ({
  execute: vi.fn(),
  query: vi.fn().mockResolvedValue([]),
  queryOne: vi.fn().mockResolvedValue(null),
  // Puzzle 2 / puzzle 3 additions — production code now goes through these.
  getPool: vi.fn().mockReturnValue({
    connect: vi.fn().mockResolvedValue({
      query: vi.fn().mockResolvedValue({ rows: [] }),
      release: vi.fn(),
    }),
  }),
  queryWith: vi.fn().mockResolvedValue([]),
  // SQL-aware: only the message INSERT...RETURNING gets a fabricated row so
  // `addMessageReturningId` does not throw "no row". Lease / control SQL
  // queries default to null — those paths are covered by the dedicated
  // `lease-and-status` mock below.
  queryOneWith: vi.fn().mockImplementation(async (_exec: unknown, sql: string) => {
    if (typeof sql === "string" && sql.includes("INSERT INTO messages") && sql.includes("RETURNING id, created_at")) {
      return { id: 1, created_at: new Date().toISOString() };
    }
    return null;
  }),
  executeWith: vi.fn().mockResolvedValue(1),
  withTransaction: vi.fn().mockImplementation(async (fn: (client: unknown) => Promise<unknown>) => {
    const stubClient = {
      query: vi.fn().mockResolvedValue({ rows: [] }),
      release: vi.fn(),
    };
    return await fn(stubClient);
  }),
}));

// Puzzle 3 atomic lease helpers — production calls these via dynamic imports
// from runner/turn-loop/wake paths. Default outcomes: claimed lease + no
// pending control request. Per-test overrides via `mockImplementationOnce`.
vi.mock("@vex-agent/engine/runtime/lease-and-status.js", () => ({
  claimRunLeaseAndFlipToRunning: vi.fn().mockResolvedValue({
    outcome: "claimed",
    previousStatus: "paused_wake",
    lease: {
      sessionId: "s",
      missionRunId: "r",
      ownerId: "test-owner",
      processKind: "electron_main",
      acquiredAt: new Date(),
      heartbeatAt: new Date(),
      expiresAt: new Date(),
    },
    wakeCancelledCount: 0,
  }),
  claimSessionLease: vi.fn().mockResolvedValue({
    outcome: "claimed",
    lease: {
      sessionId: "s",
      missionRunId: null,
      ownerId: "test-owner",
      processKind: "electron_main",
      acquiredAt: new Date(),
      heartbeatAt: new Date(),
      expiresAt: new Date(),
    },
  }),
  observeAndApplyControl: vi.fn().mockResolvedValue({ outcome: "no_request" }),
}));

vi.mock("@vex-agent/engine/runtime/lease-handle.js", () => ({
  createLeaseHandle: vi.fn().mockReturnValue({
    lease: {
      sessionId: "s",
      missionRunId: null,
      ownerId: "test-owner",
      processKind: "electron_main",
      acquiredAt: new Date(),
      heartbeatAt: new Date(),
      expiresAt: new Date(),
    },
    ownerId: "test-owner",
    release: vi.fn().mockResolvedValue(undefined),
    onLeaseLost: vi.fn(),
  }),
}));

vi.mock("@vex-agent/engine/runtime/release-and-emit.js", () => ({
  releaseLeaseAndEmitControlState: vi.fn().mockResolvedValue(undefined),
}));

// Wave 3: the $VEX own-token banner inside buildTurnPromptStack reaches the
// public DexScreener/Virtuals APIs — stub it so the turn loop stays hermetic
// ("" = banner omitted, the fail-soft contract).
// Every turn's prompt stack reads the bridge capability snapshot, and a cold
// snapshot refreshes itself from Khalani's live chain list. Pin the cold-start
// view so no test here reaches the Khalani API.
vi.mock("@vex-agent/tools/protocols/khalani/capability-snapshot.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@vex-agent/tools/protocols/khalani/capability-snapshot.js")>()),
  getBridgeCapabilityView: async () => ({ kind: "unavailable" }),
}));
vi.mock("@vex-agent/engine/prompts/own-token-banner.js", () => ({
  buildOwnTokenBanner: vi.fn().mockResolvedValue(""),
}));

vi.mock("@vex-agent/tools/protocols/catalog.js", () => ({
  PROTOCOL_TOOLS: [],
  PROTOCOL_NAMESPACE_ALLOWLIST: [],
}));

// Spy on getOpenAITools (real impl preserved) so band-recompute tests can
// observe the per-turn ToolVisibilityContext that buildTurnPromptStack now
// projects the tools array from — replacing the removed per-band callback.
const mockGetOpenAITools = vi.hoisted(() => vi.fn());
vi.mock("@vex-agent/tools/registry.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@vex-agent/tools/registry.js")>();
  return {
    ...actual,
    getOpenAITools: (ctx: Parameters<typeof actual.getOpenAITools>[0]) => {
      mockGetOpenAITools(ctx);
      return actual.getOpenAITools(ctx);
    },
  };
});

const { runTurnLoop } = await import("../../../../../vex-agent/engine/core/turn-loop.js");

describe("turn-loop", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetSessionForLoop.mockResolvedValue({ tokenCount: 0 });
    mockForcedFallback.mockResolvedValue({
      kind: "committed",
      generation: 1,
      archivedMessages: 3,
      jobId: 7,
      redactionCounts: { hard: 0, mask: 0 },
      planMode: "prefix",
    });
  });

  function makeContext(overrides = {}) {
    return {
      sessionId: "session-1",
      sessionKind: "agent" as const,
      sessionPermission: "restricted" as const,
      missionId: null,
      missionRunId: null,
      selectedEvmWallet: null,
      selectedSolanaWallet: null,
      walletPolicy: { kind: "none" as const },
      loadedDocuments: new Map<string, string>(),
      ...overrides,
    };
  }

  function makeProvider(responses: Array<{
    content?: string | null;
    toolCalls?: Array<{ id: string; name: string; arguments: Record<string, unknown> }> | null;
    promptTokens?: number;
  }>) {
    let callIndex = 0;
    return {
      chatCompletion: vi.fn().mockImplementation(() => {
        const resp = responses[callIndex] ?? responses[responses.length - 1];
        callIndex++;
        return Promise.resolve({
          content: resp.content ?? null,
          toolCalls: resp.toolCalls ?? null,
          usage: {
            promptTokens: resp.promptTokens ?? 1000,
            completionTokens: 200,
            cachedTokens: 0,
            reasoningTokens: 0,
          },
        });
      }),
      calculateCost: vi.fn().mockReturnValue({ totalCost: 0.001, currency: "USD", breakdown: { promptCost: 0, completionCost: 0, cachedSavings: 0, reasoningCost: 0 } }),
    };
  }

  // 9-5a: a provider whose stream the consumer can abort. `chatCompletion` is
  // present (so a non-streaming fallback would be visible) but must NOT be
  // called when streaming aborts.
  function makeStreamingProvider(stream: () => AsyncGenerator<StreamChunk>) {
    return {
      chatCompletionStream: stream,
      chatCompletion: vi.fn(),
      calculateCost: vi.fn().mockReturnValue({ totalCost: 0.001, currency: "USD", breakdown: { promptCost: 0, completionCost: 0, cachedSavings: 0, reasoningCost: 0 } }),
    };
  }

  function makeConfig() {
    return {
      provider: "openrouter",
      model: "test-model",
      contextLimit: 128000,
      maxOutputTokens: 4096,
      inputPricePerM: 3,
      outputPricePerM: 15,
    };
  }

  const defaultLoopConfig = {
    maxIterations: 10,
    timeoutMs: 60000,
    contextLimit: 128000,
  };

  // ── Chat mode ───────────────────────────────────────────────

  describe("chat mode", () => {
    it("stops after text response", async () => {
      const provider = makeProvider([{ content: "Hello!" }]);
      const result = await runTurnLoop(
        makeContext(), [], null, 0, provider as any, makeConfig() as any, [],
        defaultLoopConfig,
      );

      expect(result.text).toBe("Hello!");
      expect(result.toolCallsMade).toBe(0);
      expect(result.stopReason).toBeNull();
      expect(provider.chatCompletion).toHaveBeenCalledTimes(1);
    });

    it("handles tool call then text response", async () => {
      const provider = makeProvider([
        { toolCalls: [{ id: "call-1", name: "discover_tools", arguments: { query: "balance" } }] },
        { content: "Your balance is 2.5 SOL" },
      ]);
      mockDispatchTool.mockResolvedValue({ success: true, output: '{"balance":"2.5"}' });

      const result = await runTurnLoop(
        makeContext(), [], null, 0, provider as any, makeConfig() as any, [],
        defaultLoopConfig,
      );

      expect(result.text).toBe("Your balance is 2.5 SOL");
      expect(result.toolCallsMade).toBe(1);
      const [, toolContext] = mockDispatchTool.mock.calls[0];
      expect(toolContext).toMatchObject({
        sourceSurface: "vex_agent",
        sourceSession: "session-1",
      });
    });

    it("chat-turn inferenceAbortSignal aborts the stream + persists partial text as chat_stopped (9-5a)", async () => {
      const controller = new AbortController();
      const provider = makeStreamingProvider(async function* (): AsyncGenerator<StreamChunk> {
        yield { type: "content", text: "par" };
        yield { type: "content", text: "tial" };
        controller.abort();
        yield { type: "content", text: "DROPPED" };
      });
      const result = await runTurnLoop(
        makeContext(), [], null, 0, provider as any, makeConfig() as any, [],
        defaultLoopConfig,
        {}, undefined, controller.signal, // promptOptions, abortSignal, inferenceAbortSignal
      );

      expect(result.stopReason).toBe("user_stopped");
      // Partial text persisted as chat_stopped via appendMessage (mocked).
      const stopped = mockAddMessage.mock.calls.find(
        (c) => (c[2] as { messageType?: string } | undefined)?.messageType === "chat_stopped",
      );
      expect(stopped).toBeDefined();
      expect((stopped![1] as { content: string }).content).toBe("partial");
      // Aborted stream must NOT fall back to the buffered path.
      expect(provider.chatCompletion).not.toHaveBeenCalled();

      // NO terminal stream delta on this path. The `chat_stopped` row above
      // brings its own `transcriptAppend`, and that is what retires the live
      // preview — the same handoff every ordinary turn uses. Emitting here too
      // would clear the preview BEFORE this row is refetched, reopening the
      // exact swap gap the preview machinery exists to avoid.
      const { toStreamAbortedEvent } = await import(
        "@vex-agent/engine/events/index.js"
      );
      expect(toStreamAbortedEvent).not.toHaveBeenCalled();
    });

    it("abort with EMPTY output emits the terminal delta (nothing will persist)", async () => {
      const controller = new AbortController();
      const provider = makeStreamingProvider(async function* (): AsyncGenerator<StreamChunk> {
        // Aborted before the model produced anything persistable.
        controller.abort();
        yield { type: "content", text: "DROPPED" };
      });
      const result = await runTurnLoop(
        makeContext(), [], null, 0, provider as any, makeConfig() as any, [],
        defaultLoopConfig,
        {}, undefined, controller.signal,
      );

      expect(result.stopReason).toBe("user_stopped");
      // Nothing persisted — so no `transcriptAppend` is ever coming for this
      // stream, and the preview would sit frozen until the 60 s orphan timer.
      const stopped = mockAddMessage.mock.calls.find(
        (c) => (c[2] as { messageType?: string } | undefined)?.messageType === "chat_stopped",
      );
      expect(stopped).toBeUndefined();

      const { toStreamAbortedEvent } = await import(
        "@vex-agent/engine/events/index.js"
      );
      expect(toStreamAbortedEvent).toHaveBeenCalledTimes(1);
      const [sessionId, streamId, sequence] = (
        toStreamAbortedEvent as unknown as { mock: { calls: unknown[][] } }
      ).mock.calls[0]!;
      expect(typeof sessionId).toBe("string");
      // Correlated to a real stream, continuing its sequence — a consumer must
      // be able to tell WHICH stream ended.
      expect(typeof streamId).toBe("string");
      expect((streamId as string).length).toBeGreaterThan(0);
      expect(sequence as number).toBeGreaterThanOrEqual(0);
    });

    it("boundary abortSignal (mission shape) does NOT persist a chat_stopped partial (9-5a regression)", async () => {
      const controller = new AbortController();
      controller.abort();
      const provider = makeProvider([{ content: "unused" }]);
      const result = await runTurnLoop(
        makeContext(), [], null, 0, provider as any, makeConfig() as any, [],
        defaultLoopConfig,
        {}, controller.signal, // abortSignal set; inferenceAbortSignal omitted
      );

      // Boundary stop short-circuits at the iteration-entry guard: no inference,
      // no partial chat_stopped persistence (that is chat-turn-only).
      expect(result.stopReason).toBe("user_stopped");
      const stopped = mockAddMessage.mock.calls.find(
        (c) => (c[2] as { messageType?: string } | undefined)?.messageType === "chat_stopped",
      );
      expect(stopped).toBeUndefined();
      expect(provider.chatCompletion).not.toHaveBeenCalled();

      // No inference ran, so there is no stream to declare terminated. Emitting
      // here would tell the renderer to clear a preview that never existed —
      // or, worse, a live one from an earlier turn.
      const { toStreamAbortedEvent } = await import(
        "@vex-agent/engine/events/index.js"
      );
      expect(toStreamAbortedEvent).not.toHaveBeenCalled();
    });
  });

  // ── Reasoning forwarding (CALLER level) ─────────────────────
  //
  // `saveAssistantMessage`'s own payload rules (cap, tail semantics,
  // omit-on-empty) are pinned in `assistant-reasoning-persistence.test.ts`.
  // What is pinned HERE is the wiring the production loop owns: the reasoning
  // the provider returned must actually reach that sink on both durable
  // assistant-row paths. A dropped hand-off is invisible to the sink's own
  // tests and would silently ship empty "Reasoned" blocks (contract C1).

  describe("reasoning forwarding", () => {
    /** The metadata a persisted assistant row of `messageType` would carry. */
    function persistedMetadata(messageType: string): Record<string, unknown> | undefined {
      const call = mockAddMessage.mock.calls.find(
        (c) => (c[2] as { messageType?: string } | undefined)?.messageType === messageType,
      );
      return call?.[2] as Record<string, unknown> | undefined;
    }

    it("TEXT-ONLY turn: the provider's reasoning reaches the persisted assistant row", async () => {
      const provider = {
        chatCompletion: vi.fn().mockResolvedValue({
          content: "Hello!",
          toolCalls: null,
          reasoning: "I checked the balance first",
          usage: {
            promptTokens: 1000,
            completionTokens: 200,
            cachedTokens: 0,
            reasoningTokens: 64,
          },
        }),
        calculateCost: vi.fn().mockReturnValue({
          totalCost: 0.001,
          currency: "USD",
          breakdown: { promptCost: 0, completionCost: 0, cachedSavings: 0, reasoningCost: 0 },
        }),
      };

      const result = await runTurnLoop(
        makeContext(), [], null, 0, provider as any, makeConfig() as any, [],
        defaultLoopConfig,
      );

      expect(result.text).toBe("Hello!");
      expect(persistedMetadata("chat")).toMatchObject({
        payload: { reasoning: "I checked the balance first" },
      });
    });

    it("STOPPED turn: the reasoning streamed before the abort is persisted with the partial text", async () => {
      const controller = new AbortController();
      const provider = makeStreamingProvider(async function* (): AsyncGenerator<StreamChunk> {
        yield { type: "reasoning", reasoningText: "weighing the two routes" };
        yield { type: "content", text: "par" };
        yield { type: "content", text: "tial" };
        controller.abort();
        yield { type: "content", text: "DROPPED" };
      });

      const result = await runTurnLoop(
        makeContext(), [], null, 0, provider as any, makeConfig() as any, [],
        defaultLoopConfig,
        {}, undefined, controller.signal,
      );

      expect(result.stopReason).toBe("user_stopped");
      // The user stopped MID-THOUGHT: the trace that explains the partial
      // answer is exactly the one worth keeping.
      expect(persistedMetadata("chat_stopped")).toMatchObject({
        payload: { reasoning: "weighing the two routes" },
      });
    });

    it("a turn with NO reasoning persists no payload at all — never an empty block", async () => {
      const provider = makeProvider([{ content: "Hello!" }]);
      await runTurnLoop(
        makeContext(), [], null, 0, provider as any, makeConfig() as any, [],
        defaultLoopConfig,
      );

      expect(persistedMetadata("chat")).not.toHaveProperty("payload");
    });
  });
});
