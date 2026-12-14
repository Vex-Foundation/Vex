import { requireValue } from "../../helpers/require-value.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ProtocolHandler } from "@vex-agent/tools/protocols/types.js";
import { LIGHTER_TOOLS } from "@vex-agent/tools/protocols/lighter/manifest.js";
import { executeProtocolTool } from "@vex-agent/tools/protocols/runtime.js";
import { isPreparedActionFollowUpSource } from "@vex-agent/tools/registry/prepared-action-sources.js";
import { makeProtocolContext } from "./_test-context.js";

// The REAL handlers run, each wrapped so a test can see whether the runtime
// let a call reach it at all.
const handlerRan = vi.hoisted(() => vi.fn<(toolId: string) => void>());
vi.mock("@vex-agent/tools/protocols/catalog.js", async () => {
  const actual = await vi.importActual<typeof import("@vex-agent/tools/protocols/catalog.js")>(
    "@vex-agent/tools/protocols/catalog.js",
  );
  return {
    ...actual,
    getProtocolHandler: (toolId: string): ProtocolHandler | undefined => {
      const real = actual.getProtocolHandler(toolId);
      if (real === undefined) return undefined;
      return async (params, context) => {
        handlerRan(toolId);
        return real(params, context);
      };
    },
  };
});

const EXECUTION_TOOLS = [
  "lighter.order.create",
  "lighter.order.cancel",
  "lighter.order.modify",
  "lighter.order.cancelAll",
  "lighter.position.close",
  "lighter.deposit",
  "lighter.withdraw",
  "lighter.withdraw.claim",
  "lighter.key.register",
  "lighter.fees.approve",
] as const;

afterEach(() => {
  vi.unstubAllGlobals();
  handlerRan.mockClear();
});

describe("Lighter tool surface safety", () => {
  it.each(LIGHTER_TOOLS)("$toolId rejects approval injected through tool arguments", async (manifest) => {
    const network = vi.fn(() => { throw new Error("Unexpected network access"); });
    vi.stubGlobal("fetch", network);

    const result = await executeProtocolTool({
      toolId: manifest.toolId,
      params: { ...manifest.exampleParams, approved: true },
    }, makeProtocolContext({ sessionId: "lighter-safety-test" }));

    expect(result.success).toBe(false);
    expect(result.pendingApproval).not.toBe(true);
    expect(result.output).toContain("approved");
    expect(network).not.toHaveBeenCalled();
  });

  // A dryRun cannot bypass approval on any Lighter execution tool. None of
  // them has a preview, so the handler would ignore the flag and act for real.
  // Since 2026-12-14 the runtime REFUSES the flag in every mode, before any
  // card: a card would show the real action while the model called it a
  // practice run, and approving it would run it for real. Nothing is signed,
  // no handler runs and no card is raised.
  it.each(EXECUTION_TOOLS)("%s cannot bypass approval using dryRun in restricted mode: refused, no card, nothing runs", async (toolId) => {
    const network = vi.fn(() => { throw new Error("Unexpected network access"); });
    vi.stubGlobal("fetch", network);
    const manifest = requireValue(LIGHTER_TOOLS.find((tool) => tool.toolId === toolId));

    const result = await executeProtocolTool({ toolId, params: { ...executionParams(toolId), dryRun: true } },
      makeProtocolContext({ sessionId: "lighter-safety-test", sessionPermission: "restricted" }));

    expect(result.success).toBe(false);
    expect(result.pendingApproval).toBeUndefined();
    expect(result.output).toContain(`${toolId} does not support dryRun`);
    expect(result.output).toContain("nothing was signed");
    expect(result.actionKind).toBe(manifest.actionKind);
    expect(handlerRan).not.toHaveBeenCalled();
    expect(network).not.toHaveBeenCalled();
  });

  // The same call without dryRun still stops at Restricted's card: the
  // refusal above replaced the card only for the flag, not for the action.
  it.each(EXECUTION_TOOLS)("%s without dryRun still requires an approval card in restricted mode", async (toolId) => {
    const network = vi.fn(() => { throw new Error("Unexpected network access"); });
    vi.stubGlobal("fetch", network);
    const manifest = requireValue(LIGHTER_TOOLS.find((tool) => tool.toolId === toolId));

    const result = await executeProtocolTool({ toolId, params: executionParams(toolId) },
      makeProtocolContext({ sessionId: "lighter-safety-test", sessionPermission: "restricted" }));

    expect(result.success).toBe(false);
    expect(result.pendingApproval).toBe(true);
    expect(result.output).toMatch(/approv/i);
    expect(result.actionKind).toBe(manifest.actionKind);
    expect(handlerRan).not.toHaveBeenCalled();
    expect(network).not.toHaveBeenCalled();
  });

  // Full access and an approved resume refuse the flag the same way: a card
  // raised before the rule, approved after it, fails instead of running.
  it.each(EXECUTION_TOOLS)("%s refuses dryRun in Full access and on an approved resume", async (toolId) => {
    const network = vi.fn(() => { throw new Error("Unexpected network access"); });
    vi.stubGlobal("fetch", network);

    for (const context of [
      makeProtocolContext({ sessionId: "lighter-safety-test", sessionPermission: "full" }),
      makeProtocolContext({ sessionId: "lighter-safety-test", approved: true, approvalId: "approval-before-the-rule" }),
      makeProtocolContext({
        sessionId: "lighter-safety-test", sessionPermission: "full", approved: true, approvalId: "approval-before-the-rule",
      }),
    ]) {
      const result = await executeProtocolTool({ toolId, params: { ...executionParams(toolId), dryRun: true } }, context);
      expect(result.success).toBe(false);
      expect(result.pendingApproval).toBeUndefined();
      expect(result.output).toContain(`${toolId} does not support dryRun`);
    }
    expect(handlerRan).not.toHaveBeenCalled();
    expect(network).not.toHaveBeenCalled();
  });

  // The prepare and preview tools are not mutating, but each hands the engine
  // a follow-up that executes the real action (with no card in Full access, as
  // a card in Restricted), and each handler ignores dryRun. So dryRun is
  // refused there too, in every mode, and the handler never runs to produce
  // the follow-up (review M-2).
  const PREPARE_TOOLS = LIGHTER_TOOLS.filter((tool) => isPreparedActionFollowUpSource(tool.toolId));

  it("every Lighter prepare or preview that hands off a follow-up is covered", () => {
    expect(PREPARE_TOOLS.map((tool) => tool.toolId).sort()).toEqual([
      "lighter.deposit.prepare",
      "lighter.fees.approve.prepare",
      "lighter.key.register.prepare",
      "lighter.order.cancel.prepare",
      "lighter.order.cancelAll.prepare",
      "lighter.order.create.prepare",
      "lighter.order.modify.prepare",
      "lighter.order.preview",
      "lighter.position.close.prepare",
      "lighter.position.protect",
      "lighter.withdraw.claim.prepare",
      "lighter.withdraw.prepare",
    ]);
  });

  it.each(PREPARE_TOOLS)("$toolId refuses dryRun in Restricted, Full access and on an approved resume", async (manifest) => {
    const network = vi.fn(() => { throw new Error("Unexpected network access"); });
    vi.stubGlobal("fetch", network);

    for (const context of [
      makeProtocolContext({ sessionId: "lighter-safety-test", sessionPermission: "restricted" }),
      makeProtocolContext({ sessionId: "lighter-safety-test", sessionPermission: "full" }),
      makeProtocolContext({ sessionId: "lighter-safety-test", approved: true, approvalId: "approval-before-the-rule" }),
    ]) {
      const result = await executeProtocolTool(
        { toolId: manifest.toolId, params: { ...manifest.exampleParams, dryRun: true } },
        context,
      );
      expect(result.success).toBe(false);
      expect(result.pendingApproval).toBeUndefined();
      expect(result.preparedActionFollowUp).toBeUndefined();
      expect(result.output).toContain(`${manifest.toolId} does not support dryRun`);
    }
    expect(handlerRan).not.toHaveBeenCalled();
    expect(network).not.toHaveBeenCalled();
  });

  // Every EXECUTION_TOOLS entry now auto-approves under full access (see each
  // handler's `sessionPermission === "full"` branch) instead of returning
  // `pendingApproval`, so the old "full mode still blocks" sweep no longer
  // applies here. That does NOT mean full access accepts a fabricated call:
  // it still needs a real, previously-prepared intent to act on, and a
  // fabricated id fails for that reason, not an approval reason. Proving that
  // needs a mocked DB layer, which lives in `lighter-handlers.test.ts`
  // (`still refuses a full-mode lighter.order.create for an intent nothing
  // prepared` and its siblings for the other execution tools).
  it.each(EXECUTION_TOOLS)("%s refuses an approved flag without a host approval identity", async (toolId) => {
    const network = vi.fn(() => { throw new Error("Unexpected network access"); });
    vi.stubGlobal("fetch", network);
    const result = await executeProtocolTool({ toolId, params: executionParams(toolId) },
      makeProtocolContext({ sessionId: "lighter-safety-test", approved: true }));

    expect(result.success).toBe(false);
    expect(result.pendingApproval).toBe(true);
    expect(result.output).toMatch(/approv/i);
    expect(network).not.toHaveBeenCalled();
  });
});

function executionParams(toolId: string): Record<string, unknown> {
  const manifest = requireValue(LIGHTER_TOOLS.find((tool) => tool.toolId === toolId));
  return {
    ...manifest.exampleParams,
    ...(toolId === "lighter.order.cancel" || toolId === "lighter.order.modify"
      || toolId === "lighter.order.cancelAll" || toolId === "lighter.position.close"
      ? { intentId: "lighter-lifecycle-00000000-0000-4000-8000-000000000001" }
      : {}),
  };
}
