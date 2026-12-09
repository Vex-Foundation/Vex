import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type {
  InferenceConfig,
  InferenceProvider,
  InferenceResponse,
  InferenceUsage,
  StreamChunk,
  ProviderMessage,
} from "@vex-agent/inference/types.js";
import { OpenRouterEmptyStreamError } from "@vex-agent/inference/openrouter/non-empty-stream.js";
import type {
  InferenceAttemptRecord,
  ToolDispatchTimingRecord,
  TurnRunTimingRecord,
} from "@vex-agent/db/repos/runtime-timings.js";
import {
  fakeInferenceProvider,
  withoutStreamMethod,
} from "../../../../helpers/inference-provider.js";
import { toStreamAbortedEvent } from "@vex-agent/engine/events/stream-bus.js";
import { requireValue } from "../../../../helpers/require-value.js";

// ── Mocks ─────────────────────────────────────────────────────

const mockAddMessage = vi.fn();
const mockAddEngineMessage = vi.fn();
const mockGetLiveMessages = vi.fn().mockResolvedValue([]);
const mockGetOperatorInstructionsAfter = vi.fn().mockResolvedValue([]);
const mockDispatchTool = vi.fn();
const mockStreamEmit = vi.fn();
const mockToStreamDeltaEvent = vi.fn((sessionId: string, streamId: string, sequence: number, chunk: StreamChunk) => ({
  sessionId, streamId, sequence, chunk,
}));
const mockIncrementIterations = vi.fn().mockResolvedValue(1);
const mockUpdateStatus = vi.fn();
const mockSetLastCheckpoint = vi.fn();

// The turn loop registers a compaction-apply boundary action. Stubbed inert
// here: none of these tests exercise compaction, and the real module pulls the
// archive/messages graph these harnesses deliberately mock. The action's own
// behaviour lives in `turn-loop/compaction-apply-consumer.test.ts`.
// The turn loop's structured bound reporting (rule 05) is asserted below, so
// the logger is a real spy rather than a silent stub.
const mockLoggerWarn = vi.fn();
// These suites pin the stall BOUND itself (three unproductive rounds, then
// no_progress), which is the behaviour with stall recovery switched off.
// Recovery's own flow (one recovery call, then a stop if it also fails) is
// covered in stall-recovery.test.ts.
vi.mock("@vex-agent/engine/core/runner/stall-recovery.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@vex-agent/engine/core/runner/stall-recovery.js")>()),
  STALL_RECOVERY_ENABLED: false,
}));

vi.mock("@utils/logger.js", () => ({
  default: {
    warn: (...a: unknown[]) => mockLoggerWarn(...a),
    error: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
  },
}));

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
  streamDeltaBus: { emit: (...a: unknown[]) => mockStreamEmit(...a), subscribe: vi.fn(), size: vi.fn(), clear: vi.fn() },
  toStreamAbortedEvent,
  toStreamDeltaEvent: (sessionId: string, streamId: string, sequence: number, chunk: StreamChunk) =>
    mockToStreamDeltaEvent(sessionId, streamId, sequence, chunk),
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

// Runtime-timing writes are captured, not executed (Kairos Phase 1). The
// thunk runs synchronously so each test can read the rows it produced.
const mockInsertTurnRunTiming = vi
  .fn<(record: TurnRunTimingRecord) => Promise<void>>()
  .mockResolvedValue(undefined);
const mockInsertInferenceAttempt = vi
  .fn<(record: InferenceAttemptRecord) => Promise<void>>()
  .mockResolvedValue(undefined);
const mockInsertToolDispatchTiming = vi
  .fn<(record: ToolDispatchTimingRecord) => Promise<void>>()
  .mockResolvedValue(undefined);
vi.mock("@vex-agent/db/repos/runtime-timings.js", () => ({
  insertTurnRunTiming: (record: TurnRunTimingRecord) => mockInsertTurnRunTiming(record),
  insertInferenceAttempt: (record: InferenceAttemptRecord) => mockInsertInferenceAttempt(record),
  insertToolDispatchTiming: (record: ToolDispatchTimingRecord) =>
    mockInsertToolDispatchTiming(record),
  recordInBackground: (_label: string, write: () => Promise<void>) => {
    void write();
  },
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
vi.mock("@vex-agent/engine/runtime/lease-and-status.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@vex-agent/engine/runtime/lease-and-status.js")>()),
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
const { MAX_CONSECUTIVE_UNPRODUCTIVE_ROUNDS } = await import(
  "../../../../../vex-agent/engine/core/runner/unproductive-rounds.js"
);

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

  /**
   * A FULLY typed `InferenceProvider` double. The sibling helpers above predate
   * the test-escape ratchet and reach `runTurnLoop` through `as any`; new tests
   * may not, so this one implements the whole interface and the scripted arms
   * are typed against it. Rounds are scripted per call index; the last entry
   * repeats, exactly like `makeProvider`.
   */
  function makeTypedProvider(parts: {
    readonly completions?: ReadonlyArray<{
      readonly content?: string | null;
      readonly reasoning?: string | null;
    }>;
    readonly streamRounds?: ReadonlyArray<readonly StreamChunk[]>;
    readonly streamThrows?: () => Error;
    readonly onChatCompletion?: () => void;
    readonly onStream?: () => void;
    readonly onRequest?: (messages: readonly ProviderMessage[]) => void;
  }): InferenceProvider {
    let completionIndex = 0;
    let streamIndex = 0;
    const usage: InferenceUsage = {
      promptTokens: 1000,
      completionTokens: 0,
      totalTokens: 1000,
    };
    return {
      id: "fake",
      displayName: "Fake",
      loadConfig: async () => null,
      describeModel: async () => null,
      chatCompletion: async (): Promise<InferenceResponse> => {
        parts.onChatCompletion?.();
        const scripted = parts.completions ?? [{ content: "" }];
        const round = scripted[completionIndex] ?? scripted[scripted.length - 1];
        completionIndex += 1;
        return {
          content: round.content ?? null,
          toolCalls: null,
          usage,
          reasoning: round.reasoning ?? null,
          finishReason: "stop",
          generationId: null,
          servingProvider: null,
          malformedToolCallCount: 0,
        };
      },
      chatCompletionSimple: async () => ({ content: "", usage }),
      chatCompletionStream: async function* (messages): AsyncGenerator<StreamChunk> {
        parts.onRequest?.(messages);
        parts.onStream?.();
        if (parts.streamThrows) throw parts.streamThrows();
        const scripted = parts.streamRounds ?? [];
        const round = scripted[streamIndex] ?? scripted[scripted.length - 1] ?? [];
        streamIndex += 1;
        for (const chunk of round) yield chunk;
      },
      getBalance: async () => null,
      calculateCost: () => ({
        totalCost: 0.001,
        currency: "USD",
        breakdown: { promptCost: 0, completionCost: 0, cachedSavings: 0, reasoningCost: 0 },
      }),
    };
  }

  /** The typed config the scripted rounds above run under. */
  function makeTypedConfig(): InferenceConfig {
    return {
      provider: "openrouter",
      model: "test-model",
      contextLimit: 128000,
      maxOutputTokens: 4096,
      inputPricePerM: 3,
      outputPricePerM: 15,
      priceCurrency: "USD",
      cachePricePerM: null,
      cacheWritePricePerM: null,
      reasoningPricePerM: null,
      supportsReasoningEffort: false,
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

  describe("text-only tool-call guard", () => {
    const markup = '<｜DSML｜function_calls><｜DSML｜invoke name="lighter__order_cancel">';
    const feedback = "Your last reply wrote a tool call as text";
    const notice = "Tool call written as text, not run";
    const searchCall: StreamChunk = {
      type: "tool_call_delta", toolCallIndex: 0, toolCallId: "reissued",
      toolCallName: "ToolSearch", toolCallArgsDelta: '{"query":"select:lighter__positions_list"}',
    };

    it("withholds raw preview markup, saves a notice and gives one structured recovery request", async () => {
      const requests: string[] = [];
      const provider = makeTypedProvider({
        onRequest: (messages) => requests.push(JSON.stringify(messages)),
        streamRounds: [
          [...[...markup].map((text) => ({ type: "content" as const, text })), { type: "done", finishReason: "stop" }],
          [searchCall, { type: "done", finishReason: "tool_calls" }],
          [{ type: "content", text: "Done." }, { type: "done", finishReason: "stop" }],
        ],
      });
      mockDispatchTool.mockResolvedValue({ success: true, output: '{}' });
      const result = await runTurnLoop(makeContext(), [], null, 0, provider, makeTypedConfig(), [], defaultLoopConfig);
      expect(result.text).toBe("Done.");
      expect(result.toolCallsMade).toBe(1);
      expect(mockDispatchTool).toHaveBeenCalledTimes(1);
      expect(requireValue(requests[1])).toContain(feedback);
      expect(requireValue(requests[1])).not.toContain(markup);
      expect(requireValue(requests[2])).not.toContain(feedback);
      expect(requireValue(mockAddMessage.mock.calls[0])[1]).toMatchObject({ role: "assistant", content: notice });
      const previewText = mockToStreamDeltaEvent.mock.calls.map((call) => call[3].text ?? "").join("");
      expect(previewText).not.toContain("DSML");
      expect(previewText).not.toContain("lighter__order_cancel");
    });

    it("parks a structured recovery that still requires approval", async () => {
      const provider = makeTypedProvider({ streamRounds: [
        [{ type: "content", text: markup }, { type: "done", finishReason: "stop" }],
        [{ type: "tool_call_delta", toolCallIndex: 0, toolCallId: "cancel-approval",
          toolCallName: "lighter__order_cancel", toolCallArgsDelta: '{"environment":"rhc","orderId":"123"}' },
        { type: "done", finishReason: "tool_calls" }],
      ] });
      mockDispatchTool.mockResolvedValue({
        success: false, output: "Approval required", pendingApproval: true,
        actionKind: "user_wallet_broadcast",
      });
      const result = await runTurnLoop(makeContext(), [], null, 0, provider, makeTypedConfig(), [], defaultLoopConfig);
      expect(result.stopReason).toBe("approval_required");
      expect(result.pendingApprovals).toHaveLength(1);
      expect(mockDispatchTool).toHaveBeenCalledTimes(1);
    });

    it("OFF preserves the old reply and does not add a recovery request", async () => {
      let requests = 0;
      const provider = makeTypedProvider({ onStream: () => { requests += 1; }, streamRounds: [
        [{ type: "content", text: markup }, { type: "done", finishReason: "stop" }],
      ] });
      const result = await runTurnLoop(makeContext(), [], null, 0, provider, makeTypedConfig(), [], {
        ...defaultLoopConfig, textToolCallGuard: false,
      });
      expect(result.text).toBe(markup);
      expect(requests).toBe(1);
      expect(mockDispatchTool).not.toHaveBeenCalled();
      expect(requireValue(mockAddMessage.mock.calls[0])[1]).toMatchObject({ content: markup });
      expect(mockToStreamDeltaEvent.mock.calls.map((call) => call[3].text ?? "").join("")).toBe(markup);
    });

    it("leaves a real structured batch on the normal dispatch path", async () => {
      const requests: string[] = [];
      const provider = makeTypedProvider({ onRequest: (messages) => requests.push(JSON.stringify(messages)), streamRounds: [
        [{ type: "content", text: markup }, searchCall, { type: "done", finishReason: "tool_calls" }],
        [{ type: "content", text: "Done." }, { type: "done", finishReason: "stop" }],
      ] });
      mockDispatchTool.mockResolvedValue({ success: true, output: '{}' });
      const result = await runTurnLoop(makeContext(), [], null, 0, provider, makeTypedConfig(), [], defaultLoopConfig);
      expect(result.toolCallsMade).toBe(1);
      expect(requireValue(requests[1])).not.toContain(feedback);
      expect(requireValue(mockAddMessage.mock.calls[0])[1]).toMatchObject({ content: markup });
    });

    it("stops a repeated text-only call after one correction, without dispatch", async () => {
      let requests = 0;
      const provider = makeTypedProvider({ onStream: () => { requests += 1; }, streamRounds: [
        [{ type: "content", text: markup }, { type: "done", finishReason: "stop" }],
      ] });
      const result = await runTurnLoop(makeContext(), [], null, 0, provider, makeTypedConfig(), [], defaultLoopConfig);
      expect(result).toMatchObject({ text: notice, toolCallsMade: 0, stopReason: "no_progress" });
      expect(requests).toBe(2);
      expect(mockDispatchTool).not.toHaveBeenCalled();
      expect(mockAddMessage).toHaveBeenCalledTimes(2);
    });

    it("preserves quoted documentation without a correction request", async () => {
      const content = '```xml\n<function_calls><invoke name="ToolSearch">\n```';
      let requests = 0;
      const provider = makeTypedProvider({ onStream: () => { requests += 1; }, streamRounds: [
        [...[...content].map((text) => ({ type: "content" as const, text })), { type: "done", finishReason: "stop" }],
      ] });
      const result = await runTurnLoop(makeContext(), [], null, 0, provider, makeTypedConfig(), [], defaultLoopConfig);
      expect(result.text).toBe(content);
      expect(requests).toBe(1);
      expect(mockToStreamDeltaEvent.mock.calls.map((call) => call[3].text ?? "").join("")).toBe(content);
    });

    it("guards markup assembled across a cut-off answer and its continuation", async () => {
      const requests: string[] = [];
      const provider = makeTypedProvider({ onRequest: (messages) => requests.push(JSON.stringify(messages)), streamRounds: [
        [{ type: "content", text: "<tool" }, { type: "done", finishReason: "length" }],
        [{ type: "content", text: '_call name="ToolSearch">' }, { type: "done", finishReason: "stop" }],
        [{ type: "content", text: "Done." }, { type: "done", finishReason: "stop" }],
      ] });
      const result = await runTurnLoop(makeContext(), [], null, 0, provider, makeTypedConfig(), [], defaultLoopConfig);
      expect(result.text).toBe("Done.");
      expect(requests).toHaveLength(3);
      expect(requireValue(requests[2])).toContain(feedback);
      expect(requireValue(mockAddMessage.mock.calls[0])[1]).toMatchObject({ content: notice });
      expect(mockAddMessage).toHaveBeenCalledTimes(2);
      expect(mockDispatchTool).not.toHaveBeenCalled();
    });

    it("preserves a fenced example whose markup arrives in the continuation", async () => {
      const prefix = "Example:\n```xml\n";
      const continuation = '<function_calls><invoke name="ToolSearch">\n```';
      const requests: string[] = [];
      const provider = makeTypedProvider({ onRequest: (messages) => requests.push(JSON.stringify(messages)), streamRounds: [
        [{ type: "content", text: prefix }, { type: "done", finishReason: "length" }],
        [{ type: "content", text: continuation }, { type: "done", finishReason: "stop" }],
      ] });
      const result = await runTurnLoop(makeContext(), [], null, 0, provider, makeTypedConfig(), [], defaultLoopConfig);
      expect(result.text).toBe(prefix + continuation);
      expect(requests).toHaveLength(2);
      expect(requests.join("")).not.toContain(feedback);
      expect(mockAddMessage).toHaveBeenCalledTimes(1);
      expect(requireValue(mockAddMessage.mock.calls[0])[1]).toMatchObject({ content: prefix + continuation });
      expect(mockToStreamDeltaEvent.mock.calls.map((call) => call[3].text ?? "").join("")).toBe(prefix + continuation);
    });

    it("saves only the notice if Stop interrupts markup in a continuation", async () => {
      const controller = new AbortController();
      let requests = 0;
      const provider = fakeInferenceProvider({ chatCompletionStream: async function* () {
        requests += 1;
        if (requests === 1) {
          yield { type: "content", text: "<｜DS" };
          yield { type: "done", finishReason: "length" };
        } else {
          yield { type: "content", text: 'ML｜function_calls><｜DSML｜invoke name="ToolSearch">' };
          controller.abort();
          yield { type: "done", finishReason: "stop" };
        }
      } });
      const result = await runTurnLoop(makeContext(), [], null, 0, provider, makeTypedConfig(), [],
        defaultLoopConfig, {}, undefined, controller.signal);
      expect(result.stopReason).toBe("user_stopped");
      expect(requests).toBe(2);
      expect(mockAddMessage).toHaveBeenCalledTimes(1);
      expect(requireValue(mockAddMessage.mock.calls[0])[1]).toMatchObject({ content: notice });
      expect(mockDispatchTool).not.toHaveBeenCalled();
    });

    it("keeps cutoff timeout handling and never corrects a timed-out continuation", async () => {
      const requests: string[] = [];
      const provider = fakeInferenceProvider({ chatCompletionStream: async function* (messages) {
        requests.push(JSON.stringify(messages));
        if (requests.length === 1) {
          yield { type: "content", text: "<tool" };
          yield { type: "done", finishReason: "length" };
        } else {
          yield { type: "content", text: '_call name="ToolSearch">' };
          await new Promise<void>((resolve) => setTimeout(resolve, 30));
          yield { type: "done", finishReason: "stop" };
        }
      } });
      const result = await runTurnLoop(makeContext(), [], null, 0, provider, {
        ...makeTypedConfig(), streamIdleTimeoutMs: 5,
      }, [], defaultLoopConfig);
      expect(requests).toHaveLength(2);
      expect(requests.join("")).not.toContain(feedback);
      expect(result.text).toBe("<tool\n\n_(Answer cut off at the output limit.)_");
      expect(mockAddMessage).toHaveBeenCalledTimes(1);
      expect(mockDispatchTool).not.toHaveBeenCalled();
    });

    it("drops pending markup from malformed batches and spends only the existing stall bound", async () => {
      const requests: string[] = [];
      const provider = makeTypedProvider({ onRequest: (messages) => requests.push(JSON.stringify(messages)), streamRounds: [
        [{ type: "content", text: markup }, searchCall,
          { type: "tool_call_delta", toolCallIndex: 1, toolCallId: "malformed", toolCallName: "ToolSearch", toolCallArgsDelta: "not-json" },
          { type: "done", finishReason: "tool_calls" }],
      ] });
      const result = await runTurnLoop(makeContext(), [], null, 0, provider, makeTypedConfig(), [], defaultLoopConfig);
      expect(result.stopReason).toBe("no_progress");
      expect(requests).toHaveLength(MAX_CONSECUTIVE_UNPRODUCTIVE_ROUNDS);
      expect(requests.join("")).not.toContain(feedback);
      expect(mockDispatchTool).not.toHaveBeenCalled();
      expect(mockAddMessage).not.toHaveBeenCalled();
      expect(mockToStreamDeltaEvent.mock.calls.map((call) => call[3].text ?? "").join("")).not.toContain("DSML");
    });

    it("drops a pending opener on timeout without spending a text-guard correction", async () => {
      let requests = 0;
      const requestMessages: string[] = [];
      const provider = fakeInferenceProvider({ chatCompletionStream: async function* (messages) {
        requests += 1;
        requestMessages.push(JSON.stringify(messages));
        yield { type: "content", text: "<｜DS" };
        await new Promise<void>((resolve) => setTimeout(resolve, 30));
        yield { type: "done", finishReason: "stop" };
      } });
      const result = await runTurnLoop(makeContext(), [], null, 0, provider, {
        ...makeTypedConfig(), streamIdleTimeoutMs: 5,
      }, [], defaultLoopConfig);
      expect(result.stopReason).toBe("no_progress");
      expect(requests).toBe(MAX_CONSECUTIVE_UNPRODUCTIVE_ROUNDS);
      expect(requestMessages.join("")).not.toContain(feedback);
      expect(mockAddMessage).not.toHaveBeenCalled();
      expect(mockDispatchTool).not.toHaveBeenCalled();
      expect(mockToStreamDeltaEvent.mock.calls.map((call) => call[3].text ?? "").join("")).toBe("");
    });

    it("sanitizes a stopped partial reply and never spends a correction request after Stop", async () => {
      const controller = new AbortController();
      let requests = 0;
      const provider = fakeInferenceProvider({
        chatCompletionStream: async function* () {
          requests += 1;
          yield { type: "content", text: markup };
          controller.abort();
          yield { type: "done", finishReason: "stop" };
        },
      });
      const result = await runTurnLoop(makeContext(), [], null, 0, provider, makeTypedConfig(), [],
        defaultLoopConfig, {}, undefined, controller.signal);
      expect(result.stopReason).toBe("user_stopped");
      expect(requests).toBe(1);
      expect(mockDispatchTool).not.toHaveBeenCalled();
      expect(requireValue(mockAddMessage.mock.calls[0])[1]).toMatchObject({ content: notice });
    });
  });

  // ── Iteration limit ─────────────────────────────────────────

  describe("iteration limit", () => {
    it("stops at maxIterations for mission", async () => {
      const provider = makeProvider([
        { content: "Still working..." },
        { content: "Still going..." },
      ]);

      const result = await runTurnLoop(
        makeContext({ sessionKind: "mission", missionRunId: "run-1" }),
        [], null, 0, provider as any, makeConfig() as any, [],
        { ...defaultLoopConfig, maxIterations: 0 },
      );

      expect(result.stopReason).toBe("iteration_limit");
    });

    // The test above never executes the loop BODY (`maxIterations: 0`), so it
    // proves only the post-loop fallback assignment. This one reaches the limit
    // by actually consuming iterations: a mission run does not break on text,
    // so a provider that always answers with text spins until the cap.
    it("reaches the limit by consuming iterations, not by a zero budget", async () => {
      const provider = makeProvider([{ content: "Still working..." }]);

      const result = await runTurnLoop(
        makeContext({ sessionKind: "mission", missionRunId: "run-1" }),
        [], null, 0, provider as any, makeConfig() as any, [],
        { ...defaultLoopConfig, maxIterations: 4 },
      );

      expect(result.stopReason).toBe("iteration_limit");
      // Four rounds actually ran, and each was PRODUCTIVE - a working agent
      // must reach the real budget rather than being cut short by the stall
      // detector, whose counter every one of these rounds reset.
      expect(provider.chatCompletion).toHaveBeenCalledTimes(4);
      expect(result.text).toBe("Still working...");
    });
  });

  // ── Unproductive rounds (the v0.2.6 stall) ──────────────────
  //
  // Before this bound existed a round with neither text nor tool calls took
  // NEITHER dispatch branch: nothing was persisted, nothing was logged, and the
  // `for` loop simply asked the model the identical question again - fifty
  // times, then apologised about a "tool-use budget" that was never spent.
  describe("a model that returns nothing stops the turn early", () => {
    it.each([
      ["empty string", ""],
      ["null content", null],
      ["whitespace only", "   \n  "],
    ])("stops on no_progress after %s responses, well before the iteration limit", async (_label, content) => {
      const provider = makeProvider([{ content }]);

      const result = await runTurnLoop(
        makeContext(), [], null, 0, provider as any, makeConfig() as any, [],
        { ...defaultLoopConfig, maxIterations: 50 },
      );

      expect(result.stopReason).toBe("no_progress");
      // The BOUND, not the budget: three rounds, not fifty. Reverting the
      // detector makes this 50 and the stop reason `iteration_limit`.
      expect(provider.chatCompletion).toHaveBeenCalledTimes(
        MAX_CONSECUTIVE_UNPRODUCTIVE_ROUNDS,
      );
      // Nothing was executed and nothing was persisted - the round produced no
      // assistant row, which is exactly why repeating it could never help.
      expect(result.toolCallsMade).toBe(0);
      expect(result.text).toBe(null);
      expect(mockAddMessage).not.toHaveBeenCalled();
    });

    it("a productive round RESETS the counter, so a long task is never cut short", async () => {
      // Two blanks, then real work, then two blanks: five rounds, never three
      // consecutive blanks, so the stall bound must not fire.
      const provider = makeProvider([
        { content: "" },
        { content: "" },
        { toolCalls: [{ id: "call-1", name: "web_research", arguments: { query: "x" } }] },
        { content: "" },
        { content: "" },
        { content: "Finished." },
      ]);
      mockDispatchTool.mockResolvedValue({ success: true, output: '{"ok":true}' });

      const result = await runTurnLoop(
        makeContext(), [], null, 0, provider as any, makeConfig() as any, [],
        { ...defaultLoopConfig, maxIterations: 50 },
      );

      expect(result.stopReason).toBe(null);
      expect(result.text).toBe("Finished.");
      expect(result.toolCallsMade).toBe(1);
    });

    it("counts CONSECUTIVE blanks only across the whole turn", async () => {
      // One blank, work, then three blanks in a row: the run of three fires.
      const provider = makeProvider([
        { content: "" },
        { toolCalls: [{ id: "call-1", name: "web_research", arguments: { query: "x" } }] },
        { content: "" },
        { content: "" },
        { content: "" },
        { content: "unreachable" },
      ]);
      mockDispatchTool.mockResolvedValue({ success: true, output: '{"ok":true}' });

      const result = await runTurnLoop(
        makeContext(), [], null, 0, provider as any, makeConfig() as any, [],
        { ...defaultLoopConfig, maxIterations: 50 },
      );

      expect(result.stopReason).toBe("no_progress");
      // 1 blank + 1 tool round + 3 blanks = 5 rounds; the sixth is never asked.
      expect(provider.chatCompletion).toHaveBeenCalledTimes(5);
      // Real work DID happen before the stall - the user-facing copy and the
      // retry gate both depend on this count being truthful.
      expect(result.toolCallsMade).toBe(1);
    });

    it("counts a REASONING-ONLY round as blank, exactly like an empty one", async () => {
      // A model that thinks without answering. The inference layer hands the
      // reasoning-only completion back AS a completion (it stopped throwing on
      // one), so this bound is the only thing standing between it and fifty
      // billed repeats of the identical prompt.
      let streamCalls = 0;
      const provider = makeTypedProvider({
        streamRounds: [[
          { type: "reasoning", reasoningText: "thinking hard" },
          { type: "done", finishReason: "stop" },
        ]],
        onStream: () => { streamCalls += 1; },
      });

      const result = await runTurnLoop(
        makeContext(), [], null, 0, provider, makeTypedConfig(), [],
        { ...defaultLoopConfig, maxIterations: 50 },
      );

      expect(result.stopReason).toBe("no_progress");
      expect(streamCalls).toBe(MAX_CONSECUTIVE_UNPRODUCTIVE_ROUNDS);
      expect(result.text).toBe(null);
      expect(mockAddMessage).not.toHaveBeenCalled();
      // Logged as blank AND as reasoning-only: the model spent output tokens,
      // it just never answered.
      const blankLog = mockLoggerWarn.mock.calls.find(
        (c) => c[0] === "engine.turn.unproductive_round",
      );
      expect(blankLog).toBeDefined();
      expect(blankLog?.[1]).toMatchObject({ reasoningOnly: true });
    });

    it("a reasoning-only round does NOT reset the counter", async () => {
      // Blank, reasoning-only, blank is a run of THREE, not two runs of one:
      // if reasoning counted as progress the turn would sail past the bound.
      let streamCalls = 0;
      const provider = makeTypedProvider({
        streamRounds: [
          [{ type: "done", finishReason: "stop" }],
          [
            { type: "reasoning", reasoningText: "still thinking" },
            { type: "done", finishReason: "stop" },
          ],
          [{ type: "done", finishReason: "stop" }],
          [{ type: "content", text: "unreachable" }, { type: "done", finishReason: "stop" }],
        ],
        onStream: () => { streamCalls += 1; },
      });

      const result = await runTurnLoop(
        makeContext(), [], null, 0, provider, makeTypedConfig(), [],
        { ...defaultLoopConfig, maxIterations: 50 },
      );

      expect(result.stopReason).toBe("no_progress");
      expect(streamCalls).toBe(MAX_CONSECUTIVE_UNPRODUCTIVE_ROUNDS);
      expect(result.text).toBe(null);
    });

    it("a provider whose streams are all empty stops at the blank bound, not with an error", async () => {
      // End to end over the reconciled policy: every streaming attempt fails
      // the bounded empty-stream failover with its typed 502, the buffered
      // fallback answers with nothing either, and the turn loop - not the
      // inference layer - decides what that means. Restore the inference-layer
      // throw and this turn rejects on round one instead of stopping with
      // `no_progress` on round three.
      let completions = 0;
      const provider = makeTypedProvider({
        completions: [{ content: "" }],
        streamThrows: () => new OpenRouterEmptyStreamError({
          reason: "stream_exhausted",
          chunksSeen: 0,
          bytesSeen: 0,
        }),
        onChatCompletion: () => { completions += 1; },
      });

      const result = await runTurnLoop(
        makeContext(), [], null, 0, provider, makeTypedConfig(), [],
        { ...defaultLoopConfig, maxIterations: 50 },
      );

      expect(result.stopReason).toBe("no_progress");
      expect(completions).toBe(MAX_CONSECUTIVE_UNPRODUCTIVE_ROUNDS);
      expect(result.text).toBe(null);
      expect(mockAddMessage).not.toHaveBeenCalled();
    });

    it("reports what the turn consumed when the stall bound fires", async () => {
      const provider = makeProvider([{ content: "" }]);

      await runTurnLoop(
        makeContext({ missionRunId: "run-9" }),
        [], null, 0, provider as any, makeConfig() as any, [],
        { ...defaultLoopConfig, maxIterations: 50 },
      );

      // Rule 05: a bound REPORTS what it consumed. Before this the user was
      // told "I reached my budget" with no way to learn the budget was 50 or
      // that every one of those rounds produced nothing.
      const stopLog = mockLoggerWarn.mock.calls.find(
        (c) => c[0] === "engine.turn.no_progress_stop",
      );
      expect(stopLog).toBeDefined();
      expect(stopLog![1]).toMatchObject({
        sessionId: "session-1",
        missionRunId: "run-9",
        stopReason: "no_progress",
        iterationsUsed: MAX_CONSECUTIVE_UNPRODUCTIVE_ROUNDS,
        maxIterations: 50,
        consecutiveUnproductiveRounds: MAX_CONSECUTIVE_UNPRODUCTIVE_ROUNDS,
        toolCallsMade: 0,
        producedText: false,
      });
    });

    it("reports the same counts when the ITERATION budget is what ran out", async () => {
      const provider = makeProvider([{ content: "Still working..." }]);

      await runTurnLoop(
        makeContext({ sessionKind: "mission", missionRunId: "run-1" }),
        [], null, 0, provider as any, makeConfig() as any, [],
        { ...defaultLoopConfig, maxIterations: 3 },
      );

      const stopLog = mockLoggerWarn.mock.calls.find(
        (c) => c[0] === "engine.turn.iteration_limit_stop",
      );
      expect(stopLog).toBeDefined();
      expect(stopLog![1]).toMatchObject({
        stopReason: "iteration_limit",
        iterationsUsed: 3,
        maxIterations: 3,
        // Productive rounds all the way to the cap - the two bounds are
        // independent and the log says which one bit.
        consecutiveUnproductiveRounds: 0,
        producedText: true,
      });
    });
  });

  // ── Incomplete tool batches (Kairos R-1 / R-8) ──────────────
  //
  // A response carrying ANY tool call that could not be assembled - cut off by
  // the output limit or simply malformed - is refused whole: none of its calls
  // is dispatched, not even the valid ones, and no assistant tool-call row is
  // written. In a financial agent a surviving call can be a fund-moving
  // prepare from a plan the model never finished writing.
  describe("a response with a truncated or malformed tool call dispatches nothing", () => {
    // Argument text the logs must never carry.
    const SECRET_ARGS = '{"to":"0xfeedfacecafe","amountRaw":"424242';

    const validCall = (id: string): StreamChunk => ({
      type: "tool_call_delta",
      toolCallIndex: 0,
      toolCallId: id,
      toolCallName: "web_research",
      toolCallArgsDelta: '{"query":"0xfeedfacecafe"}',
    });
    const truncatedCall: StreamChunk = {
      type: "tool_call_delta",
      toolCallIndex: 1,
      toolCallId: "call-cut",
      toolCallName: "kyberswap_swap",
      toolCallArgsDelta: SECRET_ARGS,
    };

    function warnCalls(event: string): unknown[] {
      return mockLoggerWarn.mock.calls.filter((c) => c[0] === event).map((c) => c[1]);
    }

    async function runRounds(rounds: ReadonlyArray<readonly StreamChunk[]>) {
      let streamCalls = 0;
      const provider = makeTypedProvider({
        streamRounds: rounds,
        onStream: () => { streamCalls += 1; },
      });
      const result = await runTurnLoop(
        makeContext(), [], null, 0, provider, makeTypedConfig(), [],
        { ...defaultLoopConfig, maxIterations: 50 },
      );
      return { result, streamCalls: () => streamCalls };
    }

    it("valid + truncated (length): no dispatch, no persisted tool-call row, counted as a stall", async () => {
      const { result, streamCalls } = await runRounds([[
        validCall("call-ok"),
        truncatedCall,
        { type: "done", finishReason: "length" },
      ]]);

      expect(mockDispatchTool).not.toHaveBeenCalled();
      expect(mockAddMessage).not.toHaveBeenCalled();
      expect(result.toolCallsMade).toBe(0);
      // Three incomplete rounds in a row end the turn with the existing stop.
      expect(result.stopReason).toBe("no_progress");
      expect(streamCalls()).toBe(MAX_CONSECUTIVE_UNPRODUCTIVE_ROUNDS);

      const logs = warnCalls("engine.turn.incomplete_inference");
      expect(logs).toHaveLength(MAX_CONSECUTIVE_UNPRODUCTIVE_ROUNDS);
      expect(logs[0]).toMatchObject({
        classification: "incomplete_tool_batch",
        truncated: true,
        finishReason: "length",
        validToolCalls: 1,
        malformedToolCalls: 1,
        iteration: 0,
        consecutiveUnproductiveRounds: 1,
      });
      expect(warnCalls("engine.turn.no_progress_stop")[0]).toMatchObject({
        lastUnproductiveKind: "incomplete_tool_batch",
      });
    });

    it.each(["tool_calls", "stop"])(
      "valid + malformed (finish %s): same refusal, classified malformed rather than truncated",
      async (finishReason) => {
        const { result } = await runRounds([[
          validCall("call-ok"),
          { ...truncatedCall, toolCallArgsDelta: "not json" },
          { type: "done", finishReason },
        ]]);

        expect(mockDispatchTool).not.toHaveBeenCalled();
        expect(mockAddMessage).not.toHaveBeenCalled();
        expect(result.stopReason).toBe("no_progress");
        expect(warnCalls("engine.turn.incomplete_inference")[0]).toMatchObject({
          classification: "incomplete_tool_batch",
          truncated: false,
          finishReason,
          validToolCalls: 1,
          malformedToolCalls: 1,
        });
      },
    );

    it("all calls truncated with length: incomplete (truncated), not reasoning_exhausted", async () => {
      await runRounds([[
        { type: "reasoning", reasoningText: "planning" },
        { ...truncatedCall, toolCallIndex: 0 },
        { type: "done", finishReason: "length" },
      ]]);

      expect(mockDispatchTool).not.toHaveBeenCalled();
      expect(warnCalls("engine.turn.incomplete_inference")[0]).toMatchObject({
        classification: "incomplete_tool_batch",
        truncated: true,
        validToolCalls: 0,
        malformedToolCalls: 1,
      });
      expect(warnCalls("engine.turn.unproductive_round")).toHaveLength(0);
    });

    it("length with no content and no calls is reasoning_exhausted, counted and logged as such", async () => {
      const { result } = await runRounds([[
        { type: "reasoning", reasoningText: "thinking until the limit" },
        { type: "done", finishReason: "length" },
      ]]);

      expect(result.stopReason).toBe("no_progress");
      const logs = warnCalls("engine.turn.unproductive_round");
      expect(logs).toHaveLength(MAX_CONSECUTIVE_UNPRODUCTIVE_ROUNDS);
      expect(logs[0]).toMatchObject({
        classification: "reasoning_exhausted",
        finishReason: "length",
        reasoningOnly: true,
      });
      expect(warnCalls("engine.turn.incomplete_inference")).toHaveLength(0);
    });

    it("an empty stop round keeps the blank classification", async () => {
      await runRounds([[{ type: "done", finishReason: "stop" }]]);
      expect(warnCalls("engine.turn.unproductive_round")[0]).toMatchObject({
        classification: "blank",
      });
    });

    it("mixed classes still add up to one stall streak", async () => {
      const { result, streamCalls } = await runRounds([
        [validCall("call-ok"), truncatedCall, { type: "done", finishReason: "length" }],
        [{ type: "reasoning", reasoningText: "x" }, { type: "done", finishReason: "length" }],
        [{ type: "done", finishReason: "stop" }],
        [{ type: "content", text: "unreachable" }, { type: "done", finishReason: "stop" }],
      ]);
      expect(result.stopReason).toBe("no_progress");
      expect(streamCalls()).toBe(3);
      expect(mockDispatchTool).not.toHaveBeenCalled();
    });

    it("the model can still recover on the next round, and only that round is persisted", async () => {
      const { result } = await runRounds([
        [validCall("call-ok"), truncatedCall, { type: "done", finishReason: "length" }],
        [{ type: "content", text: "Answered." }, { type: "done", finishReason: "stop" }],
      ]);
      expect(result.stopReason).toBe(null);
      expect(result.text).toBe("Answered.");
      expect(mockDispatchTool).not.toHaveBeenCalled();
      // Exactly one row: the text answer. The refused batch left no trace.
      expect(mockAddMessage).toHaveBeenCalledTimes(1);
      expect(mockAddMessage.mock.calls[0][1]).toMatchObject({ role: "assistant", content: "Answered." });
      expect(mockAddMessage.mock.calls[0][1].toolCalls).toBeUndefined();
    });

    it("a fully valid batch is dispatched and persisted exactly as before", async () => {
      mockDispatchTool.mockResolvedValue({ success: true, output: '{"ok":true}' });
      const { result } = await runRounds([
        [
          validCall("call-a"),
          { ...validCall("call-b"), toolCallIndex: 1 },
          { type: "done", finishReason: "tool_calls" },
        ],
        [{ type: "content", text: "Done." }, { type: "done", finishReason: "stop" }],
      ]);

      expect(result.stopReason).toBe(null);
      expect(result.toolCallsMade).toBe(2);
      expect(mockDispatchTool).toHaveBeenCalledTimes(2);
      const first = mockAddMessage.mock.calls[0][1];
      expect(first.role).toBe("assistant");
      expect(first.toolCalls).toHaveLength(2);
      expect(warnCalls("engine.turn.incomplete_inference")).toHaveLength(0);
      expect(warnCalls("engine.turn.unproductive_round")).toHaveLength(0);
    });

    it("never logs tool-call argument text", async () => {
      await runRounds([[
        validCall("call-ok"),
        truncatedCall,
        { type: "done", finishReason: "length" },
      ]]);
      const everything = JSON.stringify(mockLoggerWarn.mock.calls);
      expect(everything).not.toContain("0xfeedfacecafe");
      expect(everything).not.toContain("424242");
    });
  });

  // ── Deferred save ──────────────────────────────────────────

  describe("deferred save", () => {
    it("saves assistant message with toolCalls to DB via deferred save", async () => {
      const provider = makeProvider([
        { toolCalls: [{ id: "call-1", name: "web_research", arguments: { query: "test" } }] },
        { content: "Done" },
      ]);
      mockDispatchTool.mockResolvedValue({ success: true, output: '{"results":[]}' });

      await runTurnLoop(
        makeContext(), [], null, 0, provider as any, makeConfig() as any, [],
        defaultLoopConfig,
      );

      // First addMessage call should be the assistant message with toolCalls
      expect(mockAddMessage).toHaveBeenCalled();
      const firstCall = mockAddMessage.mock.calls[0];
      expect(firstCall[1].role).toBe("assistant");
      expect(firstCall[1].toolCalls).toHaveLength(1);
      expect(firstCall[1].toolCalls[0].command).toBe("web_research");
    });

    it("saves text-only assistant message via deferred save", async () => {
      const provider = makeProvider([{ content: "Hello!" }]);

      await runTurnLoop(
        makeContext(), [], null, 0, provider as any, makeConfig() as any, [],
        defaultLoopConfig,
      );

      expect(mockAddMessage).toHaveBeenCalled();
      const [, msg, metadata] = mockAddMessage.mock.calls[0];
      expect(msg.role).toBe("assistant");
      expect(msg.content).toBe("Hello!");
      expect(metadata.source).toBe("assistant");
    });

    it("derives explorerRefs from the real tool result.data into persisted metadata", async () => {
      // Caller-level: refs are NOT injected into the sink — the turn batch
      // derives them from the dispatched tool's `result.data` (capture-shaped)
      // and threads them through to the persisted tool-result metadata.
      const provider = makeProvider([
        { toolCalls: [{ id: "call-1", name: "kyberswap_swap", arguments: {} }] },
        { content: "Done" },
      ]);
      mockDispatchTool.mockResolvedValue({
        success: true,
        output: '{"txHash":"0xabc"}',
        data: {
          txHash: "0xtop", // top-level hash is deliberately NOT paired
          _tradeCapture: { chain: "base", signature: "0xabc", walletAddress: "0xw" },
        },
      });

      await runTurnLoop(
        makeContext(), [], null, 0, provider as any, makeConfig() as any, [],
        defaultLoopConfig,
      );

      // The tool-result append (2nd addMessage call) carries the coherent ref.
      const toolResultCall = mockAddMessage.mock.calls.find(
        (c) => c[1]?.role === "tool",
      );
      expect(toolResultCall).toBeDefined();
      const metadata = toolResultCall![2] as { payload?: Record<string, unknown> };
      expect(metadata.payload?.explorerRefs).toEqual([
        { chain: "base", txRef: "0xabc" },
      ]);
    });

    it("saves assistant message BEFORE tool results (correct ordering)", async () => {
      const provider = makeProvider([
        { toolCalls: [{ id: "call-1", name: "web_research", arguments: { query: "test" } }] },
        { content: "Done" },
      ]);
      mockDispatchTool.mockResolvedValue({ success: true, output: '{"ok":true}' });

      await runTurnLoop(
        makeContext(), [], null, 0, provider as any, makeConfig() as any, [],
        defaultLoopConfig,
      );

      // Find the tool-call turn's messages (first two addMessage calls)
      const calls = mockAddMessage.mock.calls;
      // call[0] = assistant with toolCalls, call[1] = tool result
      expect(calls[0][1].role).toBe("assistant");
      expect(calls[1][1].role).toBe("tool");
      expect(calls[1][1].toolCallId).toBe("call-1");
    });
  });
  // ── Runtime measurement (Kairos Phase 1) ─────────────────────

  describe("runtime timing rows", () => {
    function turnRunRows(): TurnRunTimingRecord[] {
      return mockInsertTurnRunTiming.mock.calls.map((c) => c[0]);
    }
    function attemptRows(): InferenceAttemptRecord[] {
      return mockInsertInferenceAttempt.mock.calls.map((c) => c[0]);
    }
    /**
     * `makeProvider`'s scripted buffered rounds behind a complete, typed
     * provider. No stream method, so every round takes the buffered path
     * exactly as `makeProvider` does; `chatCompletion` is returned for the
     * tests that re-script it.
     */
    function timedProvider(responses: Parameters<typeof makeProvider>[0]) {
      const scripted = makeProvider(responses);
      const provider = withoutStreamMethod(fakeInferenceProvider({
        chatCompletion: scripted.chatCompletion,
        calculateCost: scripted.calculateCost,
      }));
      return { provider, chatCompletion: scripted.chatCompletion };
    }

    it("records one returned turn row and one attempt row per inference, sharing the turn run id", async () => {
      const { provider } = timedProvider([
        { toolCalls: [{ id: "call-1", name: "web_research", arguments: { query: "secret-arg-0xabc" } }] },
        { content: "Done with secret-content-0xdef" },
      ]);
      mockDispatchTool.mockResolvedValue({ success: true, output: '{"ok":true}' });

      const result = await runTurnLoop(
        makeContext({ missionRunId: null }), [], null, 0, provider, makeTypedConfig(), [],
        defaultLoopConfig,
      );

      expect(result.text).toBe("Done with secret-content-0xdef");
      expect(mockInsertTurnRunTiming).toHaveBeenCalledTimes(1);
      const turnRow = requireValue(turnRunRows()[0]);
      expect(turnRow).toMatchObject({
        sessionId: "session-1",
        missionRunId: null,
        sessionKind: "agent",
        outcome: "returned",
        stopReason: null,
        errorClass: null,
        iterations: 2,
        toolCalls: 1,
      });
      expect(typeof turnRow.turnRunId).toBe("string");
      expect(turnRow.startedAt).toBeInstanceOf(Date);
      expect(turnRow.totalMs as number).toBeGreaterThanOrEqual(0);

      const attempts = attemptRows();
      expect(attempts).toHaveLength(2);
      expect(attempts.map((r) => r.iteration)).toEqual([0, 1]);
      for (const row of attempts) {
        expect(row.turnRunId).toBe(turnRow.turnRunId);
        expect(row.outcome).toBe("completed");
        expect(typeof row.preInferenceMs).toBe("number");
        expect(row.preInferenceMs as number).toBeGreaterThanOrEqual(0);
        expect(typeof row.promptStackMs).toBe("number");
        expect(row.promptStackMs as number).toBeGreaterThanOrEqual(0);
        // Pre-inference covers the prompt-stack build, so it can never be shorter.
        expect(row.preInferenceMs as number).toBeGreaterThanOrEqual(row.promptStackMs as number);
      }

      // The tool batch receives the same turn run id and the round it ran in.
      expect(mockInsertToolDispatchTiming).toHaveBeenCalledTimes(1);
      const dispatchRow = requireValue(mockInsertToolDispatchTiming.mock.calls[0])[0];
      expect(dispatchRow).toMatchObject({
        turnRunId: turnRow.turnRunId,
        iteration: 0,
        toolName: "web_research",
      });

      const serialised = JSON.stringify([turnRow, ...attempts, dispatchRow]);
      expect(serialised).not.toContain("secret-arg-0xabc");
      expect(serialised).not.toContain("secret-content-0xdef");
    });

    it("reports the stop reason on a bounded exit", async () => {
      const { provider } = timedProvider([{ content: "Still working..." }]);
      const result = await runTurnLoop(
        makeContext({ sessionKind: "mission", missionRunId: "run-7" }),
        [], null, 0, provider, makeTypedConfig(), [],
        { ...defaultLoopConfig, maxIterations: 3 },
      );

      expect(result.stopReason).toBe("iteration_limit");
      expect(turnRunRows()).toHaveLength(1);
      expect(turnRunRows()[0]).toMatchObject({
        missionRunId: "run-7",
        sessionKind: "mission",
        outcome: "returned",
        stopReason: "iteration_limit",
        iterations: 3,
        toolCalls: 0,
      });
      expect(attemptRows()).toHaveLength(3);
    });

    it("records an error turn row and rethrows the original error unchanged", async () => {
      const boom = Object.assign(new Error("provider leaked secret-content-0xdef"), {
        name: "ProviderError",
        status: 500,
      });
      const { provider, chatCompletion } = timedProvider([{ content: "unused" }]);
      chatCompletion.mockRejectedValue(boom);

      let caught: unknown;
      try {
        await runTurnLoop(
          makeContext(), [], null, 0, provider, makeTypedConfig(), [],
          defaultLoopConfig,
        );
      } catch (err) {
        caught = err;
      }

      expect(caught).toBe(boom);
      expect(turnRunRows()).toHaveLength(1);
      const turnRow = requireValue(turnRunRows()[0]);
      expect(turnRow).toMatchObject({
        outcome: "error",
        stopReason: null,
        errorClass: "ProviderError:status=500",
        iterations: 1,
        toolCalls: 0,
      });
      // The failed attempt is measured too, under the same turn run.
      expect(attemptRows()).toHaveLength(1);
      expect(attemptRows()[0]).toMatchObject({
        turnRunId: turnRow.turnRunId,
        outcome: "error",
        errorClass: "ProviderError:status=500",
      });
      expect(JSON.stringify([turnRow, ...attemptRows()])).not.toContain("secret-content-0xdef");
    });

    it("records pre-loop setup from the caller's entry timestamp, and NULL without one", async () => {
      const { provider } = timedProvider([{ content: "Hi" }]);
      const entryStartedAtMs = performance.now() - 250;
      await runTurnLoop(
        makeContext(), [], null, 0, provider, makeTypedConfig(), [],
        { ...defaultLoopConfig, entryStartedAtMs },
      );
      await runTurnLoop(makeContext(), [], null, 0, provider, makeTypedConfig(), [], defaultLoopConfig);

      const [first, second] = turnRunRows();
      const withEntry = requireValue(first);
      const withoutEntry = requireValue(second);
      expect(withEntry.preLoopSetupMs as number).toBeGreaterThanOrEqual(250);
      // Pre-loop setup ends where the loop starts; it is never part of total_ms.
      expect(withEntry.preLoopSetupMs as number).toBeLessThan(250 + 5_000);
      expect(withoutEntry.preLoopSetupMs).toBeNull();
    });

    it("never reports a negative pre-loop setup for an entry stamp after the loop start", async () => {
      const { provider } = timedProvider([{ content: "Hi" }]);
      await runTurnLoop(
        makeContext(), [], null, 0, provider, makeTypedConfig(), [],
        { ...defaultLoopConfig, entryStartedAtMs: performance.now() + 60_000 },
      );
      expect(requireValue(turnRunRows()[0]).preLoopSetupMs).toBe(0);
    });

    it("accumulates the time spent awaiting assistant and tool-result writes as persistMs", async () => {
      const { provider } = timedProvider([
        { toolCalls: [{ id: "call-1", name: "web_research", arguments: { query: "q" } }] },
        { content: "Done" },
      ]);
      mockDispatchTool.mockResolvedValue({ success: true, output: '{"ok":true}' });
      // Every transcript write takes ~20 ms: assistant(tool call), tool result,
      // final assistant text = three timed writes.
      const slowWrite = () => new Promise<void>((r) => setTimeout(r, 20));
      mockAddMessage
        .mockImplementationOnce(slowWrite)
        .mockImplementationOnce(slowWrite)
        .mockImplementationOnce(slowWrite);

      await runTurnLoop(
        makeContext({ missionRunId: null }), [], null, 0, provider, makeTypedConfig(), [],
        defaultLoopConfig,
      );

      expect(mockAddMessage).toHaveBeenCalledTimes(3);
      const row = requireValue(turnRunRows()[0]);
      expect(row.persistMs as number).toBeGreaterThanOrEqual(55);
      expect(row.persistMs as number).toBeLessThanOrEqual(row.totalMs as number);
    });

    it("gives each runTurnLoop invocation its own turn run id", async () => {
      const { provider } = timedProvider([{ content: "Hi" }]);
      await runTurnLoop(makeContext(), [], null, 0, provider, makeTypedConfig(), [], defaultLoopConfig);
      await runTurnLoop(makeContext(), [], null, 0, provider, makeTypedConfig(), [], defaultLoopConfig);

      const ids = turnRunRows().map((r) => r.turnRunId);
      expect(ids).toHaveLength(2);
      expect(ids[0]).not.toBe(ids[1]);
    });
  });
});
