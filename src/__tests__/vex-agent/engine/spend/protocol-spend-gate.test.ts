/**
 * Every protocol tool meets Full access's spending limits in
 * `executeProtocolTool` (contract `vex-app/docs/SPEND_LIMITS.md`). The REAL
 * runtime, the REAL spend gate and the REAL guard run here; only the limits
 * store (in memory), the handler and the audit capture are stand-ins.
 *
 * This covers in-app chats, Full-access mission runs, the prepared follow-ups
 * the turn loop dispatches, and Studio MCP Full-access projects: all of them
 * reach a protocol handler only through `executeProtocolTool`.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ToolResult } from "@vex-agent/tools/types.js";
import type { ProtocolExecutionContext, ProtocolToolManifest } from "@vex-agent/tools/protocols/types.js";
import { makeProtocolContext } from "../../tools/_test-context.js";
import { fakeSpendStore, resetFakeSpendStore } from "./_fake-spend-store.js";

vi.mock("@vex-agent/db/repos/spend-limits.js", async () =>
  (await import("./_fake-spend-store.js")).fakeSpendLimitsModule());
vi.mock("@vex-agent/db/repos/spend-ledger.js", async () =>
  (await import("./_fake-spend-store.js")).fakeSpendLedgerModule());

const handler = vi.fn<(params: Record<string, unknown>, context: ProtocolExecutionContext) => Promise<ToolResult>>();

vi.mock("@vex-agent/tools/protocols/catalog.js", async () => {
  const actual = await vi.importActual<typeof import("@vex-agent/tools/protocols/catalog.js")>(
    "@vex-agent/tools/protocols/catalog.js",
  );
  return {
    ...actual,
    // Every tool's handler is the stand-in, so a test observes whether the
    // runtime let a call reach it at all.
    getProtocolHandler: () => handler,
  };
});
vi.mock("@vex-agent/tools/protocols/runtime/capture.js", () => ({ captureExecution: vi.fn(async () => undefined) }));
vi.mock("@utils/logger.js", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

const { executeProtocolTool } = await import("@vex-agent/tools/protocols/runtime.js");
const { evaluateSpendGate } = await import("@vex-agent/tools/protocols/runtime/spend-gate.js");

const savedJupiter = process.env.JUPITER_API_KEY;
beforeAll(() => {
  process.env.JUPITER_API_KEY = "test-key";
});
afterAll(() => {
  if (savedJupiter === undefined) delete process.env.JUPITER_API_KEY;
  else process.env.JUPITER_API_KEY = savedJupiter;
});

beforeEach(() => {
  resetFakeSpendStore();
  handler.mockReset();
  handler.mockResolvedValue({ success: true, output: "order placed", data: { signature: "sig-1" } });
});

function full(overrides: Partial<ProtocolExecutionContext> = {}): ProtocolExecutionContext {
  return makeProtocolContext({ sessionPermission: "full", sessionId: "session-1", ...overrides });
}

function buy(amountUsdc: number, context: ProtocolExecutionContext) {
  return executeProtocolTool(
    { toolId: "solana.predict.buy", params: { marketId: "m-1", side: "yes", amountUsdc } },
    context,
  );
}

describe("executeProtocolTool in Full access", () => {
  it("over the per-trade limit: the same pending card Restricted raises, with the sentence, and nothing runs", async () => {
    const result = await buy(240, full());
    expect(result.pendingApproval).toBe(true);
    expect(result.success).toBe(false);
    expect(result.output).toContain("This is $240, over your $100 per-trade limit, so it is waiting for your approval.");
    expect(result.actionKind).toBe("user_wallet_broadcast");
    expect(handler).not.toHaveBeenCalled();
    expect(fakeSpendStore.ledger).toHaveLength(0);
  });

  it("under the limits: executes, and the reservation is committed", async () => {
    const result = await buy(40, full());
    expect(result.success).toBe(true);
    expect(result.pendingApproval).toBeUndefined();
    expect(handler).toHaveBeenCalledTimes(1);
    expect(fakeSpendStore.ledger.map((row) => [row.input.usd, row.status])).toEqual([[40, "committed"]]);
  });

  it("over what is left of the daily limit asks; the daily total counts what earlier actions spent", async () => {
    for (let i = 0; i < 5; i += 1) expect((await buy(90, full())).success).toBe(true);
    const result = await buy(90, full());
    expect(result.pendingApproval).toBe(true);
    expect(result.output).toContain("over what is left of your $500 daily limit ($50)");
  });

  it("a failure that proves nothing COUNTS; a documented refusal before broadcast releases (review C2)", async () => {
    handler.mockResolvedValueOnce({ success: false, output: "read-back failed after broadcast" });
    await buy(40, full());
    handler.mockResolvedValueOnce({
      success: false,
      output: "rejected before broadcast - nothing went on-chain",
      data: { _executionId: 7, status: "rejected_before_broadcast", reason: "blockhash" },
    });
    await buy(40, full());
    expect(fakeSpendStore.ledger.map((row) => row.status)).toEqual(["committed", "released"]);
  });

  it("a handler that throws COUNTS: it may have thrown after broadcasting (review I1)", async () => {
    handler.mockRejectedValueOnce(new Error("aborted during the post-deposit poll"));
    const result = await buy(40, full());
    expect(result.success).toBe(false);
    expect(fakeSpendStore.ledger.map((row) => row.status)).toEqual(["committed"]);
  });

  it("a failure that left a signature on chain still counts", async () => {
    handler.mockResolvedValueOnce({ success: false, output: "broadcast, outcome unknown", data: { signature: "sig-2" } });
    await buy(40, full());
    expect(fakeSpendStore.ledger.map((row) => row.status)).toEqual(["committed"]);
  });

  it("paused: even $1 waits for approval", async () => {
    resetFakeSpendStore({ paused: true });
    const result = await buy(1, full());
    expect(result.pendingApproval).toBe(true);
    expect(result.output).toContain("Pause all is on, so this waits for your approval.");
    expect(handler).not.toHaveBeenCalled();
  });

  it("limits off: executes exactly as Full access always has, recording nothing", async () => {
    resetFakeSpendStore({ perTradeUsd: null, dailyUsd: null });
    expect((await buy(10_000, full())).success).toBe(true);
    expect(fakeSpendStore.ledger).toHaveLength(0);
  });

  it("fails closed to a card when the limits cannot be read", async () => {
    fakeSpendStore.readThrows = true;
    const result = await buy(1, full());
    expect(result.pendingApproval).toBe(true);
    expect(result.output).toContain("Vex could not read your spending limits");
    expect(handler).not.toHaveBeenCalled();
  });

  it("a resume from an approved card runs and is not counted again", async () => {
    const result = await buy(10_000, full({ approved: true, approvalId: "appr-1" }));
    expect(result.success).toBe(true);
    expect(fakeSpendStore.ledger).toHaveLength(0);
  });

  it("a Full-access mission run is covered and names its run", async () => {
    expect((await buy(240, full({ missionId: "m-1", missionRunId: "run-1" }))).pendingApproval).toBe(true);
    await buy(20, full({ missionId: "m-1", missionRunId: "run-1" }));
    expect(fakeSpendStore.ledger[0]?.input.actor).toEqual({ sessionId: "session-1", missionRunId: "run-1", projectId: null });
  });

  it("a Studio MCP Full-access project is covered and names its project", async () => {
    const studio = full({ approvalSurface: "studio_mcp", studioProjectId: "project-7" });
    expect((await buy(240, studio)).pendingApproval).toBe(true);
    await buy(20, studio);
    expect(fakeSpendStore.ledger[0]?.input.actor.projectId).toBe("project-7");
  });
});

describe("a dryRun the tool cannot honour is refused before anything runs, in every mode (review C1)", () => {
  // Each of these handlers ignores dryRun and signs for real.
  const AFFECTED = [
    "solana.swap.execute",
    "solana.predict.buy",
    "solana.lend.deposit",
    "solana.lend.borrowOperate",
    "lighter.order.create",
    "lighter.order.modify",
    "lighter.deposit",
    "lighter.fees.approve",
  ];

  for (const toolId of AFFECTED) {
    it(`${toolId}: Full access, dryRun: true is refused and the handler never runs`, async () => {
      resetFakeSpendStore({ perTradeUsd: null, dailyUsd: null });
      const result = await executeProtocolTool({ toolId, params: { dryRun: true } }, full());
      expect(result.success).toBe(false);
      expect(result.pendingApproval).toBeUndefined();
      expect(result.output).toContain(`${toolId} does not support dryRun`);
      expect(handler).not.toHaveBeenCalled();
    });
  }

  // Owner decision 2026-12-14: the refusal holds in EVERY mode. In Restricted
  // a card would show the real action while the model called it a practice
  // run, and approving it would run it for real; so no card is raised.
  for (const toolId of AFFECTED) {
    it(`${toolId}: Restricted, dryRun: true is refused with no card and the handler never runs`, async () => {
      const result = await executeProtocolTool(
        { toolId, params: { dryRun: true } },
        makeProtocolContext({ sessionId: "session-1" }),
      );
      expect(result.success).toBe(false);
      expect(result.pendingApproval).toBeUndefined();
      expect(result.output).toContain(`${toolId} does not support dryRun`);
      expect(result.output).toContain("nothing was signed");
      expect(handler).not.toHaveBeenCalled();
      expect(fakeSpendStore.ledger).toHaveLength(0);
    });
  }

  it("an approved resume carrying dryRun (a card raised before the rule) is refused, not run", async () => {
    for (const context of [
      makeProtocolContext({ sessionId: "session-1", approved: true, approvalId: "approval-before-the-rule" }),
      full({ approved: true, approvalId: "approval-before-the-rule" }),
    ]) {
      const result = await executeProtocolTool(
        { toolId: "solana.predict.buy", params: { marketId: "m-1", side: "yes", amountUsdc: 40, dryRun: true } },
        context,
      );
      expect(result.success).toBe(false);
      expect(result.pendingApproval).toBeUndefined();
      expect(result.output).toContain("solana.predict.buy does not support dryRun");
    }
    expect(handler).not.toHaveBeenCalled();
    expect(fakeSpendStore.ledger).toHaveLength(0);
  });

  it("a tool with a real preview keeps it in Restricted: no refusal, no card, the handler previews", async () => {
    handler.mockResolvedValueOnce({ success: true, output: "would claim", data: { dryRun: true } });
    const result = await executeProtocolTool(
      { toolId: "pools.claim_fees", params: { token: "0x01e685d39e6bf52ad0c421a4be1e092ce684e6bb", dryRun: true } },
      makeProtocolContext({ sessionId: "session-1" }),
    );
    expect(result.success).toBe(true);
    expect(result.pendingApproval).toBeUndefined();
    expect(result.actionKind).toBe("read");
    expect(handler).toHaveBeenCalledTimes(1);
    expect(fakeSpendStore.ledger).toHaveLength(0);
  });

  it("dryRun: false is not a preview request and is left alone", async () => {
    const result = await buy(40, full());
    expect(result.success).toBe(true);
    const off = await executeProtocolTool(
      { toolId: "solana.predict.buy", params: { marketId: "m-1", side: "yes", amountUsdc: 40, dryRun: false } },
      full(),
    );
    expect(off.success).toBe(true);
  });

  it("a tool that declares simulateOnly is pointed at it", async () => {
    const result = await executeProtocolTool({ toolId: "virtuals.trade.execute", params: { dryRun: true } }, full());
    expect(result.output).toContain("Pass simulateOnly: true instead");
  });
});

describe("Restricted is unchanged", () => {
  it("raises its own card and never asks the guard", async () => {
    fakeSpendStore.readThrows = true;
    const result = await buy(1, makeProtocolContext({ sessionId: "session-1" }));
    expect(result.pendingApproval).toBe(true);
    expect(result.output).toBe("solana.predict.buy requires approval - mutating tool in restricted permission mode.");
    expect(fakeSpendStore.ledger).toHaveLength(0);
  });
});

describe("evaluateSpendGate", () => {
  const manifest = (toolId: string, overrides: Partial<ProtocolToolManifest> = {}): ProtocolToolManifest => ({
    toolId,
    publicName: toolId.replace(/\./g, "__"),
    namespace: "pools",
    lifecycle: "active",
    description: "fixture",
    mutating: true,
    actionKind: "user_wallet_broadcast",
    params: [],
    exampleParams: {},
    ...overrides,
  });
  const none = {
    prequoteVerdict: undefined, prequoteFotTax: undefined, prequoteTermLock: undefined, prequoteFeePreview: undefined,
    prequoteRiskPreview: undefined, prequoteQuoteBinding: undefined, prequoteSpendability: undefined,
    prequoteBridgeTokenPreview: undefined, prequoteAuthority: undefined, prequoteVexFee: undefined,
  };

  it("an unpriced, unclassified mutating tool asks when a limit is on", async () => {
    const outcome = await evaluateSpendGate(manifest("pools.holder_rewards_distribute"), { toolId: "pools.holder_rewards_distribute" }, {}, full(), none);
    expect(outcome.kind).toBe("return");
    if (outcome.kind !== "return") throw new Error("expected a card");
    expect(outcome.result.pendingApproval).toBe(true);
    expect(outcome.result.output).toContain("Vex could not price this action before running it");
  });

  it("the same unpriced tool proceeds with limits off", async () => {
    resetFakeSpendStore({ perTradeUsd: null, dailyUsd: null });
    const outcome = await evaluateSpendGate(manifest("pools.holder_rewards_distribute"), { toolId: "pools.holder_rewards_distribute" }, {}, full(), none);
    expect(outcome).toEqual({ kind: "proceed", reservationId: null });
  });

  it("a token launch over a limit is REFUSED, pointing at the launch form, never carded", async () => {
    for (const toolId of ["pools.launch_execute", "virtuals.launch.execute"]) {
      const outcome = await evaluateSpendGate(manifest(toolId), { toolId }, {}, full(), none);
      if (outcome.kind !== "return") throw new Error("expected a refusal");
      expect(outcome.result.pendingApproval).toBeUndefined();
      expect(outcome.result.success).toBe(false);
      expect(outcome.result.output).toContain("launch form");
      expect(outcome.result.output).toContain("Vex could not price this action before running it.");
    }
    resetFakeSpendStore({ paused: true, perTradeUsd: null, dailyUsd: null });
    const paused = await evaluateSpendGate(manifest("pools.launch_execute"), { toolId: "pools.launch_execute" }, {}, full(), none);
    if (paused.kind !== "return") throw new Error("expected a refusal");
    expect(paused.result.output.startsWith("Pause all is on. A token launch cannot wait for approval here")).toBe(true);
  });

  it("risk-reducing actions are exempt and read nothing, even while paused", async () => {
    fakeSpendStore.readThrows = true;
    for (const toolId of ["lighter.order.cancel", "lighter.order.cancelAll", "lighter.position.close", "lighter.withdraw", "lighter.withdraw.claim", "solana.predict.sell", "solana.lend.withdraw", "morpho.vault.withdraw", "pools.claim_fees"]) {
      expect(await evaluateSpendGate(manifest(toolId), { toolId }, {}, full(), none)).toEqual({ kind: "proceed", reservationId: null });
    }
  });

  it("a model-set dryRun or simulateOnly no longer skips the gate (review C1)", async () => {
    const cases: Array<[string, Record<string, unknown>]> = [
      ["solana.lend.borrowOperate", { dryRun: true }],
      ["pools.holder_rewards_distribute", { simulateOnly: true }],
    ];
    for (const [toolId, params] of cases) {
      const outcome = await evaluateSpendGate(manifest(toolId), { toolId }, params, full(), none);
      if (outcome.kind !== "return") throw new Error("expected the gate to ask");
      expect(outcome.result.pendingApproval).toBe(true);
    }
  });

  it("only a DECLARED preview skips the gate", async () => {
    fakeSpendStore.readThrows = true;
    expect((await evaluateSpendGate(manifest("khalani.bridge"), { toolId: "khalani.bridge" }, { dryRun: true }, full(), none)).kind).toBe("proceed");
  });

  it("a preview-only local write and a non-mutating tool are never covered", async () => {
    fakeSpendStore.readThrows = true;
    expect((await evaluateSpendGate(manifest("pools.launch_request_form", { actionKind: "local_write" }), { toolId: "pools.launch_request_form" }, {}, full(), none)).kind).toBe("proceed");
    expect((await evaluateSpendGate(manifest("pools.read", { mutating: false, actionKind: "read" }), { toolId: "pools.read" }, {}, full(), none)).kind).toBe("proceed");
  });

  it("the card a limit raises carries the disclosures Restricted's card would", async () => {
    const outcome = await evaluateSpendGate(manifest("pools.holder_rewards_distribute"), { toolId: "pools.holder_rewards_distribute" }, {}, full(), {
      ...none,
      prequoteVerdict: "pass",
      prequoteAuthority: { v: "1", prequoteId: "pq-1", disclosureDigest: "d" },
    });
    if (outcome.kind !== "return") throw new Error("expected a card");
    expect(outcome.result.prequote?.verdict).toBe("pass");
    expect(outcome.result.prequoteAuthority?.prequoteId).toBe("pq-1");
  });
});
