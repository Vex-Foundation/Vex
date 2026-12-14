/**
 * A Full-access MISSION that meets a spending limit pauses in
 * `paused_approval` (contract `vex-app/docs/SPEND_LIMITS.md`, rule 6).
 *
 * The limit's card is the same `pendingApproval: true` result Restricted
 * raises, so the turn loop's one approval writer (`enqueueApprovalIntent`)
 * takes it unchanged: queue row, intent row and the run flipped to
 * `paused_approval`, in one transaction. This feeds it the result the REAL
 * spend gate produced for a Full-access mission run.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EngineContext } from "@vex-agent/engine/types/engine-context.js";
import type { ProtocolToolManifest } from "@vex-agent/tools/protocols/types.js";
import { makeProtocolContext, makeTestContext } from "../../tools/_test-context.js";
import { resetFakeSpendStore } from "./_fake-spend-store.js";

vi.mock("@vex-agent/db/repos/spend-limits.js", async () =>
  (await import("./_fake-spend-store.js")).fakeSpendLimitsModule());
vi.mock("@vex-agent/db/repos/spend-ledger.js", async () =>
  (await import("./_fake-spend-store.js")).fakeSpendLedgerModule());

const enqueueWith = vi.fn();
const createWith = vi.fn();
const updateStatus = vi.fn();
vi.mock("@vex-agent/db/repos/approvals.js", () => ({ enqueueWith: (...a: unknown[]) => enqueueWith(...a), rejectWith: vi.fn() }));
vi.mock("@vex-agent/db/repos/approval-intents.js", () => ({
  createWith: (...a: unknown[]) => createWith(...a),
  markDecisionWith: vi.fn(async () => true),
}));
vi.mock("@vex-agent/db/repos/mission-runs.js", () => ({ updateStatus: (...a: unknown[]) => updateStatus(...a) }));
vi.mock("@vex-agent/engine/runtime/lease-and-status.js", () => ({
  acquireSessionControlLock: vi.fn(async () => undefined),
  gateOnOperatorStopWithClient: vi.fn(async () => ({ kind: "clear" })),
}));
vi.mock("@vex-agent/db/client.js", () => ({
  withTransaction: async (fn: (client: object) => Promise<unknown>) => fn({}),
  executeWith: vi.fn(async () => 1),
  queryWith: vi.fn(async () => []),
  queryOneWith: vi.fn(async () => null),
}));
vi.mock("@utils/logger.js", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

const { evaluateSpendGate } = await import("@vex-agent/tools/protocols/runtime/spend-gate.js");
const { enqueueApprovalIntent } = await import("@vex-agent/engine/core/turn-loop-tool-batch/approval-stop.js");

const NO_DISCLOSURES = {
  prequoteVerdict: undefined, prequoteFotTax: undefined, prequoteTermLock: undefined, prequoteFeePreview: undefined,
  prequoteRiskPreview: undefined, prequoteQuoteBinding: undefined, prequoteSpendability: undefined,
  prequoteBridgeTokenPreview: undefined, prequoteAuthority: undefined, prequoteVexFee: undefined,
};

const MANIFEST: ProtocolToolManifest = {
  toolId: "solana.predict.buy",
  publicName: "solana__predict_buy",
  namespace: "solana",
  lifecycle: "active",
  description: "fixture",
  mutating: true,
  actionKind: "user_wallet_broadcast",
  params: [],
  exampleParams: {},
};

const ENGINE_CONTEXT: EngineContext = {
  sessionId: "session-1",
  sessionKind: "mission",
  sessionPermission: "full",
  missionId: "mission-1",
  missionRunId: "run-1",
  selectedEvmWallet: null,
  selectedSolanaWallet: null,
  walletPolicy: { kind: "none" },
  loadedDocuments: new Map(),
};

beforeEach(() => {
  vi.clearAllMocks();
  resetFakeSpendStore();
  enqueueWith.mockResolvedValue("approval-1");
});

describe("a Full-access mission over a spending limit", () => {
  it("raises the card, and the run pauses in paused_approval", async () => {
    const gate = await evaluateSpendGate(
      MANIFEST,
      { toolId: "solana.predict.buy" },
      { marketId: "m-1", side: "yes", amountUsdc: 240 },
      makeProtocolContext({ sessionPermission: "full", sessionId: "session-1", missionId: "mission-1", missionRunId: "run-1" }),
      NO_DISCLOSURES,
    );
    if (gate.kind !== "return") throw new Error("expected the limit's card");
    expect(gate.result.pendingApproval).toBe(true);

    const outcome = await enqueueApprovalIntent({
      context: ENGINE_CONTEXT,
      toolCall: { id: "call-1", name: "solana__predict_buy", arguments: { marketId: "m-1", side: "yes", amountUsdc: 240 } },
      result: gate.result,
      toolContext: makeTestContext({ sessionId: "session-1", sessionPermission: "full", missionId: "mission-1", missionRunId: "run-1", sessionKind: "mission" }),
      intentActionKind: "user_wallet_broadcast",
    });

    expect(outcome.kind).toBe("enqueued");
    expect(enqueueWith).toHaveBeenCalledTimes(1);
    expect(createWith).toHaveBeenCalledTimes(1);
    expect(updateStatus).toHaveBeenCalledWith("run-1", "paused_approval", "approval_required", undefined, expect.anything());
  });
});
