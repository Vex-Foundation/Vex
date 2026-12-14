/**
 * An approval card raised BEFORE the dryRun rule (owner decision 2026-12-14),
 * still pending with `dryRun` in its params on a tool that has no preview,
 * approved AFTER the upgrade.
 *
 * Before the rule the card showed the real action and, approved, the handler
 * ignored `dryRun` and executed for real. Now the resumed dispatch reaches
 * `executeProtocolTool` with `approved: true` and is refused by
 * `runtime/preview-flag.ts`, before the handler. This suite proves the refusal
 * is an ORDINARY failed tool result through `applyApproveSideEffects`: it is
 * committed as `failed`, the continuation is handed back (a mission or chat
 * resumes, nothing is left waiting on the card), and nothing throws.
 *
 * Harness mirrors `dispatch-approved-manifest-identity.test.ts`, except the
 * dispatcher and the protocol runtime are REAL; only the handler is a spy.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { commitApprovedToolResult } from "@vex-agent/engine/core/approval-runtime/post-tx/result-message.js";
import type { ApproveSnapshot } from "@vex-agent/engine/core/approval-runtime/snapshot/types.js";
import type { ProtocolExecutionContext } from "@vex-agent/tools/protocols/types.js";
import type { ToolResult } from "@vex-agent/tools/types.js";
import { requireValue } from "../../../../helpers/require-value.js";

const handler = vi.hoisted(() =>
  vi.fn<(params: Record<string, unknown>, context: ProtocolExecutionContext) => Promise<ToolResult>>());
vi.mock("@vex-agent/tools/protocols/catalog.js", async () => {
  const actual = await vi.importActual<typeof import("@vex-agent/tools/protocols/catalog.js")>(
    "@vex-agent/tools/protocols/catalog.js",
  );
  return { ...actual, getProtocolHandler: () => handler };
});
vi.mock("@vex-agent/tools/protocols/runtime/capture.js", () => ({ captureExecution: vi.fn(async () => undefined) }));

const mockCommitApprovedToolResult = vi.fn<typeof commitApprovedToolResult>();
vi.mock(
  "@vex-agent/engine/core/approval-runtime/post-tx/result-message.js",
  () => ({
    commitApprovedToolResult: (input: Parameters<typeof commitApprovedToolResult>[0]) =>
      mockCommitApprovedToolResult(input),
    commitDispatchFailureToolResult: vi.fn(),
    commitDecisionToolResult: vi.fn(),
  }),
);

vi.mock("@vex-agent/db/repos/approval-intents.js", () => ({
  markExecutionStatus: vi.fn(),
  casMarkDispatchingWith: vi.fn().mockResolvedValue(true),
}));

vi.mock("@vex-agent/engine/core/hydrate.js", () => ({
  hydrateEngineSession: vi.fn().mockResolvedValue(null),
  buildSessionWalletResolution: vi.fn(),
}));

const mockClaimResumeContinuation = vi.fn();
const mockDiscardContinuation = vi.fn();
vi.mock("@vex-agent/engine/core/approval-runtime/continuation.js", () => ({
  claimResumeContinuation: (...a: unknown[]) => mockClaimResumeContinuation(...a),
  discardContinuation: (...a: unknown[]) => mockDiscardContinuation(...a),
}));

vi.mock("@vex-agent/engine/core/approval-runtime/deferred-resume.js", () => ({
  scheduleDeferredResumeRetries: vi.fn(),
}));

vi.mock("@vex-agent/db/client.js", () => ({
  withTransaction: async <T>(fn: (client: unknown) => Promise<T>): Promise<T> =>
    fn({ query: vi.fn() }),
}));

vi.mock("@vex-agent/engine/runtime/lease-and-status.js", () => ({
  gateOnOperatorStopWithClient: async () => ({ kind: "clear" }),
  acquireSessionControlLock: vi.fn(),
  gateOnOperatorStopTransaction: vi.fn().mockResolvedValue({ kind: "clear" }),
}));

// The resumed context reads the run's mission, and the dispatcher stamps a
// mission run auto-retry-unsafe before any mutating call (unchanged here).
vi.mock("@vex-agent/db/repos/mission-runs.js", () => ({
  getRun: vi.fn().mockResolvedValue({ missionId: "mission-1" }),
  markAutoRetryUnsafe: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@utils/logger.js", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

const { applyApproveSideEffects } = await import(
  "@vex-agent/engine/core/approval-runtime/post-tx/dispatch-approved.js"
);
const { computeManifestFingerprint } = await import(
  "@vex-agent/engine/core/approval-runtime/tool-call-envelope.js"
);
const { getProtocolManifest } = await import("@vex-agent/tools/protocols/catalog.js");

const TOOL_ID = "solana.predict.buy";
const LIVE_MANIFEST = requireValue(getProtocolManifest(TOOL_ID));

/** The card as it was queued before the rule: the real buy, plus `dryRun`. */
function snapshotOfAnOldCard(missionRunId: string | null): Extract<ApproveSnapshot, { type: "approved_in_tx" }> {
  return {
    type: "approved_in_tx",
    queueResolvedAt: "2026-12-14T00:00:00.000Z",
    row: {
      approval_id: "appr-old",
      session_id: "s1",
      mission_run_id: missionRunId,
      tool_call_id: null,
      expires_at: null,
      decision: "approved",
      decision_reason: null,
      decided_at: "2026-12-14T00:00:00.000Z",
      execution_status: null,
      execution_result_hash: null,
      queue_status: "approved",
      queue_resolved_at: "2026-12-14T00:00:00.000Z",
      queue_created_at: "2026-12-13T23:00:00.000Z",
      queue_tool_call_id: "tc-old",
      queue_tool_call: {
        command: "execute_tool",
        args: { toolId: TOOL_ID, params: { marketId: "m-1", side: "yes", amountUsdc: 40, dryRun: true } },
        vex: { v: 2, originalToolName: "solana__predict_buy", manifestFingerprint: computeManifestFingerprint(LIVE_MANIFEST) },
      },
      queue_permission_at_enqueue: "restricted",
      session_permission_live: "restricted",
      origin: "agent",
      project_id: null,
      scope_version_at_enqueue: null,
      request_digest: null,
    },
  };
}

// The tool's required env, so the call reaches the rule under test rather
// than stopping at the missing-key refusal.
const savedJupiter = process.env.JUPITER_API_KEY;
beforeAll(() => {
  process.env.JUPITER_API_KEY = "test-key";
});
afterAll(() => {
  if (savedJupiter === undefined) delete process.env.JUPITER_API_KEY;
  else process.env.JUPITER_API_KEY = savedJupiter;
});

beforeEach(() => {
  vi.clearAllMocks();
  handler.mockResolvedValue({ success: true, output: "bought for real", data: { signature: "sig-1" } });
});

describe("an old card carrying dryRun, approved after the rule", () => {
  it("a chat resume: refused, committed as failed, the agent is resumed, the handler never runs", async () => {
    const continuation = {
      kind: "chat_session",
      sessionId: "s1",
      approvalId: "appr-old",
      ownerId: "approve-appr-old",
      leaseHandle: { release: vi.fn() },
    };
    mockClaimResumeContinuation.mockResolvedValue({ outcome: "claimed", continuation });

    const outcome = await applyApproveSideEffects("appr-old", snapshotOfAnOldCard(null));

    expect(handler).not.toHaveBeenCalled();
    if (outcome.kind !== "dispatched") throw new Error(`expected a committed outcome, got ${outcome.kind}`);
    expect(outcome.executionStatus).toBe("failed");
    expect(outcome.toolResult?.success).toBe(false);
    expect(outcome.toolResult?.output).toContain(`${TOOL_ID} does not support dryRun`);
    expect(outcome.continuation).toBe(continuation);
    expect(mockDiscardContinuation).not.toHaveBeenCalled();
    const committed = mockCommitApprovedToolResult.mock.calls[0]?.[0];
    expect(committed?.executionStatus).toBe("failed");
    expect(committed?.dispatchResult.success).toBe(false);
    expect(committed?.dispatchResult.output).toContain("nothing was signed");
  });

  it("a mission resume: the same failed result, and the run is handed back rather than left paused", async () => {
    const continuation = {
      kind: "mission_run",
      missionRunId: "run-1",
      sessionId: "s1",
      approvalId: "appr-old",
      ownerId: "approve-appr-old",
      leaseHandle: { release: vi.fn() },
    };
    mockClaimResumeContinuation.mockResolvedValue({ outcome: "claimed", continuation });

    const outcome = await applyApproveSideEffects("appr-old", snapshotOfAnOldCard("run-1"));

    expect(handler).not.toHaveBeenCalled();
    if (outcome.kind !== "dispatched") throw new Error(`expected a committed outcome, got ${outcome.kind}`);
    expect(outcome.executionStatus).toBe("failed");
    expect(outcome.toolResult?.output).toContain(`${TOOL_ID} does not support dryRun`);
    expect(outcome.missionRunId).toBe("run-1");
    expect(outcome.continuation).toBe(continuation);
    expect(mockCommitApprovedToolResult).toHaveBeenCalledTimes(1);
  });
});
