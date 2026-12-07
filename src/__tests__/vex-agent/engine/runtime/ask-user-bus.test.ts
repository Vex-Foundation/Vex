/**
 * `askUserBus`: the signal that a question is waiting, or was settled.
 *
 * The properties that matter: a thrown listener does not silence the others,
 * unsubscribe is idempotent, and the payload carries ids only, never the
 * model-written questions or the user's answers.
 */

import { beforeEach, describe, expect, it } from "vitest";
import {
  ASK_USER_EVENT_TYPE,
  askUserBus,
  emitAskUserRequested,
  emitAskUserSettled,
  type AskUserEvent,
} from "@vex-agent/engine/runtime/ask-user-bus.js";
import { launchFormBus } from "@vex-agent/engine/runtime/launch-form-bus.js";

const SESSION = "00000000-0000-4000-8000-0000000000a1";
const REQUEST = "00000000-0000-4000-8000-0000000000a2";

beforeEach(() => {
  askUserBus.clear();
  launchFormBus.clear();
});

describe("askUserBus", () => {
  it("delivers to every subscriber", () => {
    const seen: string[] = [];
    askUserBus.subscribe((e) => seen.push(`a:${e.requestId}`));
    askUserBus.subscribe((e) => seen.push(`b:${e.requestId}`));

    emitAskUserRequested({ sessionId: SESSION, requestId: REQUEST });

    expect(seen).toEqual([`a:${REQUEST}`, `b:${REQUEST}`]);
  });

  it("isolates a misbehaving listener", () => {
    const seen: string[] = [];
    askUserBus.subscribe(() => {
      throw new Error("listener blew up");
    });
    askUserBus.subscribe((e) => seen.push(e.sessionId));

    expect(() => emitAskUserRequested({ sessionId: SESSION, requestId: REQUEST })).not.toThrow();
    expect(seen).toEqual([SESSION]);
  });

  it("unsubscribe is idempotent and stops delivery", () => {
    const seen: string[] = [];
    const off = askUserBus.subscribe((e) => seen.push(e.sessionId));
    off();
    off();

    emitAskUserSettled({ sessionId: SESSION, requestId: REQUEST });

    expect(seen).toEqual([]);
    expect(askUserBus.size()).toBe(0);
  });

  it("stamps type, kind and an ISO timestamp for requested and settled", () => {
    const seen: AskUserEvent[] = [];
    askUserBus.subscribe((e) => seen.push(e));

    emitAskUserRequested({ sessionId: SESSION, requestId: REQUEST });
    emitAskUserSettled({ sessionId: SESSION, requestId: REQUEST });

    expect(seen.map((e) => e.kind)).toEqual(["requested", "settled"]);
    for (const e of seen) {
      expect(e.type).toBe(ASK_USER_EVENT_TYPE);
      expect(e.sessionId).toBe(SESSION);
      expect(e.requestId).toBe(REQUEST);
      expect(Number.isNaN(Date.parse(e.occurredAt))).toBe(false);
    }
  });

  it("carries metadata only: five keys, no question or answer text", () => {
    const seen: AskUserEvent[] = [];
    askUserBus.subscribe((e) => seen.push(e));

    emitAskUserRequested({ sessionId: SESSION, requestId: REQUEST });

    expect(Object.keys(seen[0]!).sort()).toEqual([
      "kind",
      "occurredAt",
      "requestId",
      "sessionId",
      "type",
    ]);
  });

  it("never reaches the launch-form bus", () => {
    const launchEvents: unknown[] = [];
    launchFormBus.subscribe((e) => launchEvents.push(e));

    emitAskUserRequested({ sessionId: SESSION, requestId: REQUEST });
    emitAskUserSettled({ sessionId: SESSION, requestId: REQUEST });

    expect(launchEvents).toEqual([]);
  });
});
