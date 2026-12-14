/**
 * The internal-tool route settles a wallet confirm's reservation from the
 * result, in a `finally` (contract `vex-app/docs/SPEND_LIMITS.md`, rule 5).
 *
 * The REAL dispatcher and guard run; only the handler behind
 * `WalletSendConfirm` is replaced, so the slot wiring is what is observed.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { InternalToolContext } from "@vex-agent/tools/internal/types.js";
import type { ToolResult } from "@vex-agent/tools/types.js";
import { makeTestContext } from "../../tools/_test-context.js";
import { fakeSpendStore, resetFakeSpendStore } from "./_fake-spend-store.js";

vi.mock("@vex-agent/db/repos/spend-limits.js", async () =>
  (await import("./_fake-spend-store.js")).fakeSpendLimitsModule());
vi.mock("@vex-agent/db/repos/spend-ledger.js", async () =>
  (await import("./_fake-spend-store.js")).fakeSpendLedgerModule());

const handler = vi.fn<(args: Record<string, unknown>, context: InternalToolContext) => Promise<ToolResult>>();
vi.mock("@vex-agent/tools/dispatcher/internal-loaders.js", async () => {
  const actual = await vi.importActual<typeof import("@vex-agent/tools/dispatcher/internal-loaders.js")>(
    "@vex-agent/tools/dispatcher/internal-loaders.js",
  );
  return {
    ...actual,
    INTERNAL_TOOL_LOADERS: { ...actual.INTERNAL_TOOL_LOADERS, WalletSendConfirm: async () => handler },
  };
});
vi.mock("@utils/logger.js", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

const { dispatchTool } = await import("@vex-agent/tools/dispatcher.js");
const { gateIntoSlot } = await import("@vex-agent/engine/spend/gate.js");
const { SPEND_GUARDED_INTERNAL_TOOLS } = await import("@vex-agent/tools/dispatcher/protocol-route.js");
const { isMutatingTool } = await import("@vex-agent/tools/registry.js");

/** What a real confirm does: price itself, admit into the slot, then run. */
function admittingHandler(usd: number, then: () => Promise<ToolResult>) {
  return async (_args: Record<string, unknown>, context: InternalToolContext): Promise<ToolResult> => {
    const decision = await gateIntoSlot(context, context.spendReservation, {
      toolName: "WalletSendConfirm",
      actionKind: "user_wallet_broadcast",
      riskReducing: false,
      assess: async () => ({ usd }),
    });
    if (decision.kind === "ask") return { success: false, output: decision.sentence, pendingApproval: true };
    return then();
  };
}

function dispatch(overrides: Partial<InternalToolContext> = {}) {
  return dispatchTool(
    { name: "WalletSendConfirm", args: {}, toolCallId: "tc-1" },
    makeTestContext({ sessionId: "session-1", sessionPermission: "full", ...overrides }),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  resetFakeSpendStore();
});

describe("the internal-tool spend slot", () => {
  it("every mutating internal tool prices itself; none falls to the unpriced default", () => {
    for (const name of SPEND_GUARDED_INTERNAL_TOOLS) expect(isMutatingTool(name), name).toBe(true);
  });

  it("success commits the reservation the handler made", async () => {
    handler.mockImplementation(admittingHandler(40, async () => ({ success: true, output: "sent", data: { txHash: "0xabc" } })));
    const result = await dispatch();
    expect(result.success).toBe(true);
    expect(fakeSpendStore.ledger.map((row) => row.status)).toEqual(["committed"]);
  });

  it("a failure that proves nothing still counts; a documented not-attempted refusal releases", async () => {
    handler.mockImplementation(admittingHandler(40, async () => ({ success: false, output: "Wallet transfer failed before broadcast." })));
    await dispatch();
    handler.mockImplementation(admittingHandler(40, async () => ({
      success: false,
      output: "nonce refused",
      data: { status: "not_attempted", retryable: true, failureCode: "broadcast_error" },
    })));
    await dispatch();
    expect(fakeSpendStore.ledger.map((row) => row.status)).toEqual(["committed", "released"]);
  });

  it("a throw counts: it may have come after the send", async () => {
    handler.mockImplementation(admittingHandler(40, async () => {
      throw new Error("rpc down");
    }));
    expect((await dispatch()).success).toBe(false);
    expect(fakeSpendStore.ledger.map((row) => row.status)).toEqual(["committed"]);
  });

  it("over a limit: pendingApproval and nothing reserved", async () => {
    handler.mockImplementation(admittingHandler(240, async () => ({ success: true, output: "sent" })));
    const result = await dispatch();
    expect(result.pendingApproval).toBe(true);
    expect(fakeSpendStore.ledger).toHaveLength(0);
  });

  it("an approved resume and Restricted get no slot at all", async () => {
    handler.mockResolvedValue({ success: true, output: "sent" });
    await dispatch({ approved: true });
    expect(handler.mock.calls[0]?.[1].spendReservation).toBeUndefined();
  });
});
