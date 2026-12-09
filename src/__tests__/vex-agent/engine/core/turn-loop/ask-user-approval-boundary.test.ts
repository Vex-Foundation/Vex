/**
 * An answer to a question is never an approval (desktop update feature 4).
 *
 * The scenario the guard exists for: in a Restricted chat the model asks
 * "Swap 1 ETH to USDC now?", the user picks "Yes, swap", and the model then
 * calls the swap. The answer must not stand in for the approval card: the
 * swap's call runs with `approved: false`, the REAL approval gate stops it,
 * and the turn parks on the ordinary approval card.
 *
 * Harness: the turn-loop mocks of `approval-and-batch.test.ts`. The dispatcher
 * is mocked, but its handler runs the real `evaluateApprovalGate` on the tool
 * context the turn loop built, so the assertion is about the real gate and the
 * real context, not about a stub's answer.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Message } from "@vex-agent/db/repos/messages/types.js";

// ── Mocks ─────────────────────────────────────────────────────

const mockAddMessage = vi.fn();
const mockAddEngineMessage = vi.fn();
const mockGetLiveMessages = vi.fn().mockResolvedValue([]);
const mockGetOperatorInstructionsAfter = vi.fn().mockResolvedValue([]);
const mockDispatchTool = vi.fn();
const mockIncrementIterations = vi.fn().mockResolvedValue(1);
// Resolves `true` so the terminal-safe CAS (`updateStatusIfNotTerminal`) reads
// as "the write landed"; `updateStatus` ignores the value.
const mockUpdateStatus = vi.fn().mockResolvedValue(true);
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
}));

vi.mock("@vex-agent/db/repos/mission-runs.js", () => ({
  incrementIterations: (...a: unknown[]) => mockIncrementIterations(...a),
  updateStatus: (...a: unknown[]) => mockUpdateStatus(...a),
  // The critical-band escalation writes `paused_error` through the terminal-safe
  // CAS so an operator Stop that landed during the forced compaction is not
  // overwritten. Same spy, same assertions: the guard is what changed.
  updateStatusIfNotTerminal: (...a: unknown[]) => mockUpdateStatus(...a),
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
// empty by design: tests that exercise the bridge counter add their own
// db client mocks to inject content.

const mockRejectApprovalWith = vi.fn().mockResolvedValue({ id: "approval-1" });
const mockEnqueueApprovalWith = vi.fn();
const mockCreateApprovalIntentWith = vi.fn();
const mockMarkApprovalIntentDecisionWith = vi.fn().mockResolvedValue(true);

vi.mock("@vex-agent/db/repos/approvals.js", () => ({
  enqueue: vi.fn(),
  enqueueWith: (...a: unknown[]) => mockEnqueueApprovalWith(...a),
  // The enqueue transaction auto-rejects in-transaction when the run went
  // terminal while the tool was in flight (restricted-mode stop race).
  rejectWith: (...a: unknown[]) => mockRejectApprovalWith(...a),
}));

vi.mock("@vex-agent/db/repos/approval-intents.js", () => ({
  createWith: (...a: unknown[]) => mockCreateApprovalIntentWith(...a),
  markDecisionWith: (...a: unknown[]) => mockMarkApprovalIntentDecisionWith(...a),
}));

vi.mock("@vex-agent/db/repos/usage.js", () => ({
  logUsage: vi.fn(),
}));

/**
 * SQL-aware `queryOneWith`. Named (not inline) so a test can override the
 * mission-run row the approval-enqueue transaction reads under its lock.
 */
const mockQueryOneWith = vi.fn().mockImplementation(
  async (_exec: unknown, sql: string) => defaultQueryOneWith(sql),
);

async function defaultQueryOneWith(sql: string): Promise<unknown> {
  if (typeof sql === "string" && sql.includes("INSERT INTO messages") && sql.includes("RETURNING id, created_at")) {
    return { id: 1, created_at: new Date().toISOString() };
  }
  // The approval-enqueue transaction re-reads the run under a row lock before
  // enqueueing (a terminal run auto-rejects instead of parking a live approval
  // on it). Default to a healthy `running` run; the dead-run branch overrides.
  if (typeof sql === "string" && sql.includes("FROM mission_runs") && sql.includes("FOR UPDATE")) {
    return { status: "running" };
  }
  return null;
}

vi.mock("@vex-agent/db/client.js", () => ({
  execute: vi.fn(),
  query: vi.fn().mockResolvedValue([]),
  queryOne: vi.fn().mockResolvedValue(null),
  // Puzzle 2 / puzzle 3 additions: production code now goes through these.
  getPool: vi.fn().mockReturnValue({
    connect: vi.fn().mockResolvedValue({
      query: vi.fn().mockResolvedValue({ rows: [] }),
      release: vi.fn(),
    }),
  }),
  queryWith: vi.fn().mockResolvedValue([]),
  // SQL-aware: only the message INSERT...RETURNING gets a fabricated row so
  // `addMessageReturningId` does not throw "no row". Lease / control SQL
  // queries default to null: those paths are covered by the dedicated
  // `lease-and-status` mock below.
  queryOneWith: (...a: unknown[]) => mockQueryOneWith(...a),
  executeWith: vi.fn().mockResolvedValue(1),
  withTransaction: vi.fn().mockImplementation(async (fn: (client: unknown) => Promise<unknown>) => {
    const stubClient = {
      query: vi.fn().mockResolvedValue({ rows: [] }),
      release: vi.fn(),
    };
    return await fn(stubClient);
  }),
}));

// Puzzle 3 atomic lease helpers: production calls these via dynamic imports
// from runner/turn-loop/wake paths. Default outcomes: claimed lease + no
// pending control request. Per-test overrides via `mockImplementationOnce`.
vi.mock("@vex-agent/engine/runtime/lease-and-status.js", async (importOriginal) => ({
  // `importOriginal` on purpose: the operator-stop gate the approval
  // enqueue now runs must stay the REAL implementation, driven by the SQL
  // stubs above. Stubbing it out would turn the terminal-run assertions
  // below into a test of the mock.
  ...(await importOriginal<
    typeof import("@vex-agent/engine/runtime/lease-and-status.js")
  >()),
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
// public DexScreener/Virtuals APIs: stub it so the turn loop stays hermetic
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
// projects the tools array from: replacing the removed per-band callback.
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

const { evaluateApprovalGate } = await import("@vex-agent/tools/protocols/runtime/gates.js");
// The harness stubs the protocol catalog empty for the prompt stack; the swap's
// real manifest is read from the actual module.
const { getProtocolManifest } = await vi.importActual<
  typeof import("@vex-agent/tools/protocols/catalog.js")
>("@vex-agent/tools/protocols/catalog.js");

const SWAP_TOOL = "kyberswap.swap.execute";
const SWAP_PARAMS = { chain: "base", tokenIn: "0xA", tokenOut: "0xB", amount: "1" };

/**
 * The transcript of an AskUser call the user answered "Yes, swap" to: the
 * call, and the result the engine wrote (`answersText`).
 */
function answeredQuestionHistory(): Message[] {
  const at = new Date().toISOString();
  return [
    { role: "user", content: "Should I move my ETH into USDC?", timestamp: at },
    {
      role: "assistant",
      content: "",
      toolCalls: [{
        id: "call-ask",
        command: "AskUser",
        args: {
          questions: [{
            header: "Swap",
            question: "Swap 1 ETH to USDC on Base now?",
            options: [{ label: "Yes, swap" }, { label: "No" }],
          }],
        },
      }],
      timestamp: at,
    },
    {
      role: "tool",
      toolCallId: "call-ask",
      content: [
        "The user answered your questions.",
        '1. "Swap": "Swap 1 ETH to USDC on Base now?"',
        '   Chose: "Yes, swap"',
        "This is not approval of any action.",
      ].join("\n"),
      timestamp: at,
    },
  ];
}

describe("an answered question is not an approval", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetSessionForLoop.mockResolvedValue({ tokenCount: 0 });
    mockMarkApprovalIntentDecisionWith.mockResolvedValue(true);
  });

  function restrictedChat() {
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
    };
  }

  function swapAfterAnswer() {
    let calls = 0;
    return {
      chatCompletion: vi.fn().mockImplementation(() => {
        calls++;
        return Promise.resolve({
          content: calls === 1 ? "You said yes, swapping now." : "Waiting for your approval.",
          toolCalls: calls === 1
            ? [{ id: "call-swap", name: "execute_tool", arguments: { toolId: SWAP_TOOL, params: SWAP_PARAMS } }]
            : null,
          usage: { promptTokens: 1000, completionTokens: 50, cachedTokens: 0, reasoningTokens: 0 },
        });
      }),
      calculateCost: vi.fn().mockReturnValue({
        totalCost: 0.001,
        currency: "USD",
        breakdown: { promptCost: 0, completionCost: 0, cachedSavings: 0, reasoningCost: 0 },
      }),
    };
  }

  const config = {
    provider: "openrouter",
    model: "test-model",
    contextLimit: 128000,
    maxOutputTokens: 4096,
    inputPricePerM: 3,
    outputPricePerM: 15,
  };

  it("a swap in a Restricted session after a \"Yes, swap\" answer still raises its approval card", async () => {
    const manifest = getProtocolManifest(SWAP_TOOL);
    if (manifest === undefined) throw new Error(`${SWAP_TOOL} manifest missing`);
    const seenContexts: Array<Record<string, unknown>> = [];

    // The dispatcher is mocked, but the gate it would run is the REAL one,
    // fed the tool context the turn loop built for this call.
    mockDispatchTool.mockImplementation(async (_call: unknown, toolContext: Record<string, unknown>) => {
      seenContexts.push(toolContext);
      const pending = evaluateApprovalGate(
        manifest,
        { toolId: SWAP_TOOL },
        SWAP_PARAMS,
        {
          sessionPermission: toolContext.sessionPermission as "restricted",
          approved: toolContext.approved === true,
          walletResolution: { source: "default" },
          walletPolicy: { kind: "none" },
          sessionId: "session-1",
        },
        undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      );
      return pending === undefined
        ? { success: true, output: "swapped" }
        : { ...pending, actionKind: "user_wallet_broadcast" };
    });

    const result = await runTurnLoop(
      restrictedChat() as never,
      answeredQuestionHistory(),
      null, 0, swapAfterAnswer() as never, config as never, [],
      { maxIterations: 10, timeoutMs: 60000, contextLimit: 128000 },
    );

    // The answer did not authorise anything: the swap's call ran unapproved,
    expect(seenContexts).toHaveLength(1);
    expect(seenContexts[0]!.approved).toBe(false);
    expect(seenContexts[0]!.sessionPermission).toBe("restricted");
    // so the real gate stopped it for approval, and the turn parked on the
    // ordinary approval card: one queue row, one intent, nothing executed.
    expect(result.stopReason).toBe("approval_required");
    expect(result.pendingApprovals).toHaveLength(1);
    expect(mockEnqueueApprovalWith).toHaveBeenCalledTimes(1);
    expect(mockCreateApprovalIntentWith).toHaveBeenCalledTimes(1);
    expect(mockMarkApprovalIntentDecisionWith).not.toHaveBeenCalled();
  });

  it("the same gate lets the swap through only with a real approval, which the answer never gives", () => {
    const manifest = getProtocolManifest(SWAP_TOOL);
    if (manifest === undefined) throw new Error(`${SWAP_TOOL} manifest missing`);
    const base = {
      sessionPermission: "restricted" as const,
      walletResolution: { source: "default" as const },
      walletPolicy: { kind: "none" as const },
      sessionId: "session-1",
    };
    const unapproved = evaluateApprovalGate(manifest, { toolId: SWAP_TOOL }, SWAP_PARAMS, { ...base, approved: false },
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined);
    expect(unapproved?.pendingApproval).toBe(true);
    const approved = evaluateApprovalGate(manifest, { toolId: SWAP_TOOL }, SWAP_PARAMS, { ...base, approved: true },
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined);
    expect(approved).toBeUndefined();
  });

  it("nothing on the ask-user path can set approval: no approval writes, no approved context", () => {
    const sources = [
      "src/vex-agent/engine/core/ask-user-resume.ts",
      "src/vex-agent/tools/internal/ask-user/answers.ts",
      "src/vex-agent/tools/internal/ask-user/handler.ts",
      "src/vex-agent/sync/ask-user-expiry.ts",
    ];
    for (const path of sources) {
      const code = readFileSync(resolve(process.cwd(), path), "utf8")
        .split("\n")
        .filter((line) => !/^\s*(\*|\/\/|\/\*)/.test(line))
        .join("\n");
      expect(code, path).not.toMatch(/approved\s*:\s*true/);
      expect(code, path).not.toMatch(/approval[-_]intents|approval-stop|paused_approval/);
    }
  });
});
