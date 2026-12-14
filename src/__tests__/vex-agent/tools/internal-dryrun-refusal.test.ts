/**
 * Internal tools and `dryRun` (spending-limits rule 9, review M-2).
 *
 * No internal tool declares `dryRun`, and their handlers dropped it as an
 * unknown key: `WalletSendPrepare {dryRun: true}` prepared a real transfer
 * whose confirm the engine then dispatched, and a confirm ran for real. The
 * dispatcher now refuses the key, in every mode and before the approval gate,
 * on every internal tool that signs or prepares what will be signed. No tool
 * schema or description changes, so no prompt byte moves.
 *
 * The dispatcher is REAL; each handler is a spy, so a test sees whether the
 * call reached it.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { InternalToolContext } from "@vex-agent/tools/internal/types.js";
import type { InternalHandler } from "@vex-agent/tools/dispatcher/internal-loaders.js";
import type { ToolResult } from "@vex-agent/tools/types.js";
import { makeTestContext } from "./_test-context.js";

const handlerRan = vi.hoisted(() =>
  vi.fn<(name: string, args: Record<string, unknown>, context: InternalToolContext) => Promise<ToolResult>>());

vi.mock("@vex-agent/tools/dispatcher/internal-loaders.js", async () => {
  const actual = await vi.importActual<typeof import("@vex-agent/tools/dispatcher/internal-loaders.js")>(
    "@vex-agent/tools/dispatcher/internal-loaders.js",
  );
  const spied: Record<string, () => Promise<InternalHandler>> = {};
  for (const name of Object.keys(actual.INTERNAL_TOOL_LOADERS)) {
    spied[name] = async () => (args, context) => handlerRan(name, args, context);
  }
  return { ...actual, INTERNAL_TOOL_LOADERS: spied };
});
vi.mock("@utils/logger.js", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

const { dispatchTool } = await import("@vex-agent/tools/dispatcher.js");
const { getAllTools } = await import("@vex-agent/tools/registry/lookup.js");

const COVERED = [
  "WalletSendPrepare",
  "WalletSendConfirm",
  "WalletEvmTransactionPrepare",
  "WalletEvmTransactionConfirm",
  "WalletSolanaTransactionPrepare",
  "WalletSolanaTransactionConfirm",
  "WalletWrapPrepare",
  "WalletWrapConfirm",
  "VexInferenceDepositPrepare",
  "VexInferenceDepositConfirm",
] as const;

const CONTEXTS: ReadonlyArray<readonly [string, InternalToolContext]> = [
  ["restricted", makeTestContext({ sessionId: "session-1", sessionPermission: "restricted" })],
  ["full", makeTestContext({ sessionId: "session-1", sessionPermission: "full" })],
  ["an approved resume", makeTestContext({
    sessionId: "session-1", sessionPermission: "restricted", approved: true, approvalId: "approval-before-the-rule",
  })],
];

beforeEach(() => {
  handlerRan.mockReset();
  handlerRan.mockResolvedValue({ success: true, output: "ran for real", data: { txHash: "0xabc" } });
});

describe("internal tools refuse a dryRun they cannot honour", () => {
  it("no internal tool declares dryRun, so none can honour it", () => {
    for (const tool of getAllTools()) {
      expect(JSON.stringify(tool.parameters)).not.toContain("dryRun");
    }
  });

  it("the covered set is every internal tool that signs or prepares a signature", () => {
    const covered = getAllTools()
      .filter((tool) => tool.mutating || tool.actionKind === "approval_prepare")
      // The mutating protocol aliases route to the protocol runtime, whose own
      // rule (and their strict schemas) refuse dryRun before this lane.
      .filter((tool) => !["SwapExecute", "SwapExecuteUniswap", "BridgeExecute", "BridgeExecuteRelay"].includes(tool.name))
      .map((tool) => tool.name)
      .sort();
    expect(covered).toEqual([...COVERED].sort());
  });

  for (const name of COVERED) {
    for (const [label, context] of CONTEXTS) {
      it(`${name} in ${label}: refused, no card, the handler never runs`, async () => {
        const result = await dispatchTool({ name, args: { intentId: "intent-1", dryRun: true }, toolCallId: "call-1" }, context);
        expect(result.success).toBe(false);
        expect(result.pendingApproval).toBeUndefined();
        expect(result.preparedActionFollowUp).toBeUndefined();
        expect(result.output).toContain(`${name} does not support dryRun`);
        expect(result.output).toContain("nothing was signed");
        expect(handlerRan).not.toHaveBeenCalled();
      });
    }
  }

  it("dryRun: false is not a preview request and is left to the tool", async () => {
    await dispatchTool(
      { name: "WalletSendPrepare", args: { network: "solana", dryRun: false }, toolCallId: "call-1" },
      makeTestContext({ sessionId: "session-1", sessionPermission: "full" }),
    );
    expect(handlerRan).toHaveBeenCalledTimes(1);
  });

  it("a read is left alone: a stray dryRun there moves nothing", async () => {
    const result = await dispatchTool(
      { name: "WalletBalances", args: { dryRun: true }, toolCallId: "call-1" },
      makeTestContext({ sessionId: "session-1" }),
    );
    expect(result.success).toBe(true);
    expect(handlerRan).toHaveBeenCalledTimes(1);
  });

  it("Restricted without dryRun still raises its card for a confirm", async () => {
    const result = await dispatchTool(
      { name: "WalletSendConfirm", args: { intentId: "intent-1" }, toolCallId: "call-1" },
      makeTestContext({ sessionId: "session-1" }),
    );
    expect(result.pendingApproval).toBe(true);
    expect(handlerRan).not.toHaveBeenCalled();
  });
});
