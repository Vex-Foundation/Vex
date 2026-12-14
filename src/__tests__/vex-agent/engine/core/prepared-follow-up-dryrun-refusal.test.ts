/**
 * A `dryRun` on a PREPARE tool is refused before its follow-up can exist
 * (spending-limits rule 9, review M-2).
 *
 * A prepare tool is not mutating itself, but its result carries a follow-up
 * the ENGINE dispatches: in Full access the real action runs with no card, in
 * Restricted a card for the real action is raised. Its handler ignores
 * `dryRun`, so `lighter.order.create.prepare {dryRun: true}` used to place a
 * real order in Full access, and in Restricted to put a real order on a card
 * the model had called a practice run.
 *
 * The turn batch, the dispatcher and the protocol runtime are REAL here. The
 * handlers are spies that return exactly what the real prepare returns (a
 * valid, trusted follow-up), so on the old code each case below reaches the
 * second dispatch; only the transcript and the approval enqueue are
 * stand-ins.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ToolCallRequest, ToolResult } from "@vex-agent/tools/types.js";
import type { InternalToolContext } from "@vex-agent/tools/internal/types.js";
import type { ProtocolExecutionContext } from "@vex-agent/tools/protocols/types.js";
import type { InternalHandler } from "@vex-agent/tools/dispatcher/internal-loaders.js";
import { toInjectedToolName } from "@vex-agent/tools/registry/injected-protocol-tools.js";
import { makeTestContext } from "../../tools/_test-context.js";
import { makeEngineContext } from "../_engine-context.js";

const mocks = vi.hoisted(() => ({
  dispatched: vi.fn<(call: ToolCallRequest) => void>(),
  protocolHandler: vi.fn<(toolId: string, params: Record<string, unknown>, context: ProtocolExecutionContext) => Promise<ToolResult>>(),
  internalHandler: vi.fn<(name: string, args: Record<string, unknown>, context: InternalToolContext) => Promise<ToolResult>>(),
  enqueueApprovalIntent: vi.fn(),
  persistBatchTranscript: vi.fn(),
}));

vi.mock("@vex-agent/tools/dispatcher.js", async () => {
  const actual = await vi.importActual<typeof import("@vex-agent/tools/dispatcher.js")>(
    "@vex-agent/tools/dispatcher.js",
  );
  return {
    ...actual,
    dispatchTool: (call: ToolCallRequest, context: InternalToolContext) => {
      mocks.dispatched(call);
      return actual.dispatchTool(call, context);
    },
  };
});

vi.mock("@vex-agent/tools/protocols/catalog.js", async () => {
  const actual = await vi.importActual<typeof import("@vex-agent/tools/protocols/catalog.js")>(
    "@vex-agent/tools/protocols/catalog.js",
  );
  return {
    ...actual,
    getProtocolHandler: (toolId: string) =>
      (params: Record<string, unknown>, context: ProtocolExecutionContext) =>
        mocks.protocolHandler(toolId, params, context),
  };
});

vi.mock("@vex-agent/tools/dispatcher/internal-loaders.js", async () => {
  const actual = await vi.importActual<typeof import("@vex-agent/tools/dispatcher/internal-loaders.js")>(
    "@vex-agent/tools/dispatcher/internal-loaders.js",
  );
  const spy = (name: string) => async (): Promise<InternalHandler> =>
    (args, context) => mocks.internalHandler(name, args, context);
  return {
    ...actual,
    INTERNAL_TOOL_LOADERS: {
      ...actual.INTERNAL_TOOL_LOADERS,
      WalletSendPrepare: spy("WalletSendPrepare"),
      WalletSendConfirm: spy("WalletSendConfirm"),
    },
  };
});

// Every protocol tool is callable by its injected name in this session.
vi.mock("@vex-agent/tools/registry/core-market-reads.js", async () => {
  const actual = await vi.importActual<typeof import("@vex-agent/tools/registry/core-market-reads.js")>(
    "@vex-agent/tools/registry/core-market-reads.js",
  );
  const { PROTOCOL_TOOLS } = await vi.importActual<typeof import("@vex-agent/tools/protocols/catalog.js")>(
    "@vex-agent/tools/protocols/catalog.js",
  );
  return { ...actual, getAdmittedProtocolToolIds: () => PROTOCOL_TOOLS.map((tool) => tool.toolId) };
});

vi.mock("@vex-agent/tools/protocols/runtime/capture.js", () => ({ captureExecution: vi.fn(async () => undefined) }));
vi.mock("@utils/logger.js", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock("@vex-agent/engine/core/turn-loop-tool-batch/approval-stop.js", () => ({
  assertApprovalActionKind: (result: { actionKind?: string }) => {
    if (!result.actionKind) throw new Error("missing actionKind");
    return result.actionKind;
  },
  enqueueApprovalIntent: (...args: unknown[]) => mocks.enqueueApprovalIntent(...args),
}));
vi.mock("@vex-agent/engine/core/turn-loop-tool-batch/results.js", () => ({
  BATCH_ABORTED_BY_COMPACT_OUTPUT: "aborted",
  BATCH_ABORTED_BY_USER_STOP_OUTPUT: "batch_aborted_by_user_stop",
  APPROVAL_AUTO_REJECTED_RUN_TERMINAL_OUTPUT: "approval_auto_rejected",
  APPROVAL_SKIPPED_BY_USER_STOP_OUTPUT: "approval_skipped_by_user_stop",
  APPROVAL_SKIPPED_BY_LEASE_LOST_OUTPUT: "approval_skipped_by_lease_lost",
  persistBatchTranscript: (...args: unknown[]) => mocks.persistBatchTranscript(...args),
  mapBatchOutcome: (args: { batchStopReason: string | null; toolCallsExecuted: number }) => ({
    kind: args.batchStopReason === "approval_required" ? "approval_break" : "normal_complete",
    toolCallsExecuted: args.toolCallsExecuted,
  }),
}));

const { processTurnToolBatch } = await import("@vex-agent/engine/core/turn-loop-tool-batch.js");
const { dispatchTool } = await import("@vex-agent/tools/dispatcher.js");

const LIGHTER_INTENT_ID = "lighter-exec-00000000-0000-4000-8000-000000000001";
const WALLET_INTENT_ID = "intent-00000000-0000-4000-8000-000000000001";
const EXPIRES_AT = "2030-01-01T00:00:00.000Z";

/** What the real `lighter.order.create.prepare` returns: a trusted, valid follow-up. */
function lighterPrepareResult(): ToolResult {
  return {
    success: true,
    output: "lighter create prepared",
    actionKind: "approval_prepare",
    preparedActionFollowUp: {
      toolName: "execute_tool",
      args: { toolId: "lighter.order.create", params: { intentId: LIGHTER_INTENT_ID } },
      expiresAt: EXPIRES_AT,
      approvalPreview: {
        toolName: "order.create",
        namespace: "lighter",
        criticalArgs: {
          orderSummary:
            "Buy 1 ETH at limit price 3000 (est. notional 3000) on Robinhood Chain Lighter (rhc); "
            + "good-till-time; expires 2030-01-01T00:00:00.000Z. API acceptance is not final execution.",
          marketSymbol: "ETH",
          marketType: "perp",
          baseAmountDisplay: "1",
          priceDisplay: "3000",
          triggerPriceDisplay: null,
          notionalDisplay: "3000",
          orderExpiryIso: "2030-01-01T00:00:00.000Z",
          toolId: "lighter.order.create",
          intentId: LIGHTER_INTENT_ID,
          environment: "rhc",
          accountIndex: 42,
          apiKeyIndex: 7,
          marketIndex: 0,
          side: "buy",
          baseAmountInteger: "10000",
          priceInteger: "300000",
          triggerPriceInteger: null,
          orderType: "limit",
          timeInForce: "good-till-time",
          reduceOnly: false,
          previewId: "lighter-preview-1",
          matchHash: "a".repeat(64),
        },
      },
    },
  };
}

/** What the real `WalletSendPrepare` returns. */
function walletPrepareResult(): ToolResult {
  return {
    success: true,
    output: "prepared",
    actionKind: "approval_prepare",
    preparedActionFollowUp: {
      toolName: "WalletSendConfirm",
      args: { walletFamily: "solana", intentId: WALLET_INTENT_ID },
      expiresAt: EXPIRES_AT,
      approvalPreview: {
        toolName: "WalletSendConfirm",
        criticalArgs: {
          network: "solana",
          chain: null,
          to: "3SnLmaqoEczS2ft7RLQ1BRhtsLuAauWnx9K7pDjSRQrp",
          amount: "1",
          token: null,
        },
      },
    },
  };
}

function turnContext(permission: "restricted" | "full") {
  return makeTestContext({ sessionId: "session-1", sessionPermission: permission });
}

async function runBatch(permission: "restricted" | "full", call: { name: string; arguments: Record<string, unknown> }) {
  return processTurnToolBatch({
    context: makeEngineContext({ sessionId: "session-1", sessionPermission: permission }),
    turnResult: {
      content: "A practice run.",
      reasoning: null,
      toolCalls: [{ id: "prepare-call", ...call }],
    },
    liveMessages: [],
    currentTokenCount: 0,
    contextLimit: 128_000,
    lastTextSoFar: null,
  });
}

beforeEach(() => {
  mocks.dispatched.mockReset();
  mocks.enqueueApprovalIntent.mockReset().mockResolvedValue({ kind: "enqueued", approvalId: "approval-1" });
  mocks.persistBatchTranscript.mockReset().mockResolvedValue(undefined);
  mocks.protocolHandler.mockReset().mockImplementation(async (toolId) =>
    toolId === "lighter.order.create.prepare"
      ? lighterPrepareResult()
      : { success: true, output: "order placed for real", data: { txHash: "0xabc" } });
  mocks.internalHandler.mockReset().mockImplementation(async (name) =>
    name === "WalletSendPrepare" ? walletPrepareResult() : { success: true, output: "sent for real" });
});

describe("a dryRun on a prepare tool, through the real turn batch and dispatcher", () => {
  it.each(["restricted", "full"] as const)(
    "lighter.order.create.prepare in %s: refused, no handler, no follow-up dispatch, no card",
    async (permission) => {
      const outcome = await runBatch(permission, {
        name: toInjectedToolName("lighter.order.create.prepare"),
        arguments: { previewId: "lighter-preview-1", dryRun: true },
      });

      expect(outcome.kind).toBe("normal_complete");
      expect(mocks.protocolHandler).not.toHaveBeenCalled();
      expect(mocks.dispatched).toHaveBeenCalledTimes(1);
      expect(mocks.enqueueApprovalIntent).not.toHaveBeenCalled();
      const persisted = JSON.stringify(mocks.persistBatchTranscript.mock.calls);
      expect(persisted).toContain("lighter.order.create.prepare does not support dryRun");
    },
  );

  it.each(["restricted", "full"] as const)(
    "WalletSendPrepare in %s: refused, no handler, no WalletSendConfirm, no card",
    async (permission) => {
      const outcome = await runBatch(permission, {
        name: "WalletSendPrepare",
        arguments: { network: "solana", to: "3SnLmaqoEczS2ft7RLQ1BRhtsLuAauWnx9K7pDjSRQrp", amount: "1", dryRun: true },
      });

      expect(outcome.kind).toBe("normal_complete");
      expect(mocks.internalHandler).not.toHaveBeenCalled();
      expect(mocks.dispatched).toHaveBeenCalledTimes(1);
      expect(mocks.enqueueApprovalIntent).not.toHaveBeenCalled();
      expect(JSON.stringify(mocks.persistBatchTranscript.mock.calls)).toContain("WalletSendPrepare does not support dryRun");
    },
  );

  it("the same prepare WITHOUT dryRun still hands off: Restricted raises the card for the real order", async () => {
    const outcome = await runBatch("restricted", {
      name: toInjectedToolName("lighter.order.create.prepare"),
      arguments: { previewId: "lighter-preview-1" },
    });

    expect(outcome.kind).toBe("approval_break");
    expect(mocks.protocolHandler).toHaveBeenCalledTimes(1);
    expect(mocks.dispatched).toHaveBeenCalledTimes(2);
    expect(mocks.enqueueApprovalIntent).toHaveBeenCalledTimes(1);
  });
});

describe("a dryRun on a prepare tool, dispatched as an approved resume", () => {
  it("lighter.order.create.prepare and WalletSendPrepare are refused with approved: true too", async () => {
    for (const permission of ["restricted", "full"] as const) {
      const approved = { ...turnContext(permission), approved: true, approvalId: "approval-before-the-rule" };
      const lighter = await dispatchTool({
        name: "execute_tool",
        args: { toolId: "lighter.order.create.prepare", params: { previewId: "lighter-preview-1", dryRun: true } },
        toolCallId: "resume-1",
      }, approved);
      expect(lighter.success).toBe(false);
      expect(lighter.pendingApproval).toBeUndefined();
      expect(lighter.preparedActionFollowUp).toBeUndefined();
      expect(lighter.output).toContain("lighter.order.create.prepare does not support dryRun");

      const wallet = await dispatchTool({
        name: "WalletSendPrepare",
        args: { network: "solana", to: "3SnLmaqoEczS2ft7RLQ1BRhtsLuAauWnx9K7pDjSRQrp", amount: "1", dryRun: true },
        toolCallId: "resume-2",
      }, approved);
      expect(wallet.success).toBe(false);
      expect(wallet.pendingApproval).toBeUndefined();
      expect(wallet.preparedActionFollowUp).toBeUndefined();
      expect(wallet.output).toContain("WalletSendPrepare does not support dryRun");
    }
    expect(mocks.protocolHandler).not.toHaveBeenCalled();
    expect(mocks.internalHandler).not.toHaveBeenCalled();
  });
});
