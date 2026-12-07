/**
 * `ask-user-bridge`: a valid event reaches `EV.askUser.changed` unchanged; an
 * event carrying question text, labels or answers is DROPPED and logged; an
 * unknown kind is dropped; teardown unsubscribes.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lifecycle/broadcast.js", () => ({
  broadcastToAllWindows: vi.fn(),
}));
vi.mock("../../logger/index.js", () => ({
  log: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { askUserBus, emitAskUserRequested, emitAskUserSettled } from "@vex-agent/engine/runtime/ask-user-bus.js";
import { EV } from "@shared/ipc/channels.js";
import { broadcastToAllWindows } from "../../lifecycle/broadcast.js";
import { log } from "../../logger/index.js";
import { setupAskUserBridge } from "../ask-user-bridge.js";

const SESSION = "00000000-0000-4000-8000-0000000000a1";
const REQUEST = "00000000-0000-4000-8000-0000000000a2";

const VALID = {
  type: "engine.ask_user",
  sessionId: SESSION,
  requestId: REQUEST,
  kind: "requested",
  occurredAt: "2026-12-07T00:00:00.000Z",
} as const;

beforeEach(() => {
  askUserBus.clear();
  vi.clearAllMocks();
});

describe("setupAskUserBridge", () => {
  it("broadcasts a valid event on EV.askUser.changed", () => {
    const teardown = setupAskUserBridge();
    askUserBus.emit({ ...VALID });

    expect(broadcastToAllWindows).toHaveBeenCalledWith(EV.askUser.changed, VALID);
    teardown();
  });

  it("forwards what the engine's own emitters produce, requested and settled", () => {
    const teardown = setupAskUserBridge();
    emitAskUserRequested({ sessionId: SESSION, requestId: REQUEST });
    emitAskUserSettled({ sessionId: SESSION, requestId: REQUEST });

    expect(broadcastToAllWindows).toHaveBeenCalledTimes(2);
    const kinds = vi.mocked(broadcastToAllWindows).mock.calls.map((c) => (c[1] as { kind: string }).kind);
    expect(kinds).toEqual(["requested", "settled"]);
    teardown();
  });

  it("DROPS a payload carrying question text or answers, and logs it", () => {
    const teardown = setupAskUserBridge();
    askUserBus.emit({ ...VALID, question: "Swap all my ETH?", answers: [{ selected: ["Yes"] }] } as never);

    expect(broadcastToAllWindows).not.toHaveBeenCalled();
    expect(log.warn).toHaveBeenCalled();
    teardown();
  });

  it("DROPS an unknown kind", () => {
    const teardown = setupAskUserBridge();
    askUserBus.emit({ ...VALID, kind: "approved" } as never);

    expect(broadcastToAllWindows).not.toHaveBeenCalled();
    teardown();
  });

  it("teardown unsubscribes", () => {
    const teardown = setupAskUserBridge();
    teardown();
    askUserBus.emit({ ...VALID });

    expect(broadcastToAllWindows).not.toHaveBeenCalled();
    expect(askUserBus.size()).toBe(0);
  });
});
